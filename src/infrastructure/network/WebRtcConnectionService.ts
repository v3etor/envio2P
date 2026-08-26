import type { IConnectionService, ConnectionEvent } from "../../core/interfaces/IConnectionService";

// Servidor TURN — obrigatório para atravessar NAT simétrico, CGNAT (redes
// móveis) e firewalls corporativos. Trocar o transporte de sinalização não
// substitui isso: são dois problemas diferentes.
//
// Aceita múltiplas URLs separadas por vírgula (ex: uma turn:...:3478 UDP e
// uma turns:...:5349?transport=tcp) — importante porque algumas redes
// bloqueiam UDP completamente e só a variante TCP/TLS (porta 443/5349)
// atravessa o firewall.
const TURN_URLS = ((import.meta.env.PUBLIC_TURN_URL as string) || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
const TURN_USERNAME = (import.meta.env.PUBLIC_TURN_USERNAME as string) || '';
const TURN_CREDENTIAL = (import.meta.env.PUBLIC_TURN_CREDENTIAL as string) || '';

// URL do servidor de sinalização standalone (pasta /server deste projeto).
// Em dev, o padrão aponta pro servidor rodando localmente.
const SIGNALING_WS_URL = (import.meta.env.PUBLIC_SIGNALING_WS_URL as string) || 'ws://localhost:8787';

// Railway (e plataformas parecidas) podem "dormir" o serviço após um
// tempo sem uso — a primeira conexão do dia acorda o container, o que
// pode levar bem mais que alguns segundos. 8s era curto demais e derrubava
// a primeira tentativa antes mesmo do destinatário ter chance de entrar.
const SOCKET_CONNECT_TIMEOUT_MS = 25000;
// Tempo de tolerância depois que a negociação (offer/answer) terminou mas
// o DataChannel ainda não abriu. Só conta a partir daí — não desde o
// início da sala — porque o outro lado pode simplesmente ainda não ter
// aberto o link, o que não é uma falha de rede.
const FALLBACK_TRIGGER_MS = 15000;
// "disconnected" no ICE pode se recuperar sozinho (rede instável, troca de
// rede no celular etc.) — só tratamos como o peer tendo saído de fato se
// continuar assim depois desse tempo de graça.
const DISCONNECTED_GRACE_MS = 5000;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

export class WebRtcConnectionService implements IConnectionService {

    private peerConnection: RTCPeerConnection | null = null;
    private dataChannel: RTCDataChannel | null = null;
    private socket: WebSocket | null = null;

    private role: 'sender' | 'receiver' = 'sender';
    private roomId: string = '';

    private remoteDescriptionSet = false;
    private pendingCandidates: RTCIceCandidateInit[] = [];
    // Mensagens que tentaram sair antes do socket de sinalização abrir.
    private outgoingQueue: unknown[] = [];

    // Reconexão do socket de sinalização: se ele cair no meio de uma
    // transferência (rede instável, proxy derrubando conexão ociosa), sem
    // isso a sessão inteira morria ali — e quanto maior o arquivo, mais
    // tempo a transferência leva, mais chance de pegar uma queda no meio.
    private intentionalClose = false;
    private reconnectAttempts = 0;
    private reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
    private pingIntervalId: ReturnType<typeof setInterval> | null = null;
    private periodicStatsIntervalId: ReturnType<typeof setInterval> | null = null;
    private static readonly PERIODIC_STATS_INTERVAL_MS = 10000;
    private static readonly MAX_RECONNECT_ATTEMPTS = 8;
    private static readonly PING_INTERVAL_MS = 20000;

    // Modo de compatibilidade: quando o P2P direto não fecha a tempo (ou
    // falha), os chunks/mensagens passam a trafegar pelo próprio socket de
    // sinalização (relay), em vez do DataChannel WebRTC. Mais lento, mas
    // funciona mesmo quando a rede não permite conexão direta nem via TURN.
    // IMPORTANTE: nesse modo os bytes do arquivo passam pelo servidor de
    // sinalização (só em memória, sem gravar nada em disco) — deixe isso
    // claro pro usuário na UI quando esse evento disparar.
    private usingFallback = false;
    private fallbackTimeoutId: ReturnType<typeof setTimeout> | null = null;
    private disconnectGraceTimeoutId: ReturnType<typeof setTimeout> | null = null;

    private onChunkReceivedCallback: ((chunk: ArrayBuffer) => void) | null = null;
    private onMessageReceivedCallback: ((data: any) => void) | null = null;
    private onStatusChangeCallback: ((event: ConnectionEvent) => void) | null = null;

    // Controle de fluxo apertado: manda rápido até acumular no máximo 4MB
    // sem confirmação, aí PARA e só volta a enviar quando esvaziar até 1MB.
    // Valores grandes demais (tínhamos 16MB/4MB) deixam acumular volume
    // enorme de dados não confirmados de uma vez — em conexões mais lentas
    // (relay TURN, mais latência) isso parece "travado" quando na verdade
    // é só uma fila gigante que demora MUITO pra escoar. Com um teto baixo
    // e uma meta de esvaziamento também baixa, a taxa fica controlada e
    // qualquer travamento de verdade fica óbvio nos logs (não escoar nem
    // 1MB em dezenas de segundos não tem como ser só "lento").
    private static readonly MAX_BUFFERED_AMOUNT = 4 * 1024 * 1024;
    private static readonly BUFFERED_AMOUNT_LOW_THRESHOLD = 1 * 1024 * 1024;
    // 16KB é o valor historicamente seguro e suportado por qualquer
    // navegador/versão de RTCDataChannel — usado como padrão quando não dá
    // pra descobrir o limite real negociado pela conexão.
    private static readonly DEFAULT_CHUNK_SIZE = 16 * 1024;
    // Mesmo que o navegador reporte um limite maior, nunca ultrapassa isso
    // — é só um teto de segurança extra.
    private static readonly MAX_SAFE_CHUNK_SIZE = 256 * 1024;
    // Detecção de estagnação (não é um timeout fixo de espera): só
    // consideramos travado se o buffer ficar SEM NENHUM progresso por esse
    // tempo. Loga o valor a cada checagem pra dar visibilidade real do que
    // está acontecendo (drenando devagar vs. parado de vez).
    private static readonly BUFFER_STALL_CHECK_INTERVAL_MS = 2000;
    private static readonly BUFFER_STALL_TIMEOUT_MS = 45000;

    private rtcConfig: RTCConfiguration = {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            ...(TURN_URLS.length ? [{
                urls: TURN_URLS,
                username: TURN_USERNAME,
                credential: TURN_CREDENTIAL,
            }] : [])
        ]
    };

    async joinRoom(roomId: string, role: "sender" | "receiver"): Promise<void> {
        this.role = role;

        if (!TURN_URLS.length) {
            console.warn('[turn] nenhum servidor TURN configurado — conexões entre redes restritivas (CGNAT, NAT simétrico) provavelmente vão falhar e cair no fallback.');
        }

        await this.connectSignalingSocket(roomId, role);

        this.peerConnection = new RTCPeerConnection(this.rtcConfig);

        this.peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                console.log(`[ice] candidato local: type=${event.candidate.type} protocol=${event.candidate.protocol} address=${event.candidate.address ?? '(oculto)'}`);
                this.sendSignalingMessage({ type: 'candidate', candidate: event.candidate });
            } else {
                console.log('[ice] coleta de candidatos locais finalizada');
            }
        };

        this.peerConnection.onsignalingstatechange = () => {
            console.log('[signaling-state] mudou para:', this.peerConnection?.signalingState);
        };

        this.peerConnection.onconnectionstatechange = () => {
            console.log('[connection-state] mudou para:', this.peerConnection?.connectionState);
        };

        this.peerConnection.oniceconnectionstatechange = () => {
            const state = this.peerConnection?.iceConnectionState;
            console.log('[ice] iceConnectionState mudou para:', state);

            if (state === 'failed') {
                this.clearDisconnectGrace();
                this.logConnectionStats('ice-failed');
                this.activateFallback('ice-failed');

            } else if (state === 'disconnected') {
                this.clearDisconnectGrace();
                this.disconnectGraceTimeoutId = setTimeout(() => {
                    const currentState = this.peerConnection?.iceConnectionState;
                    if (currentState === 'disconnected' || currentState === 'failed') {
                        console.warn('[ice] "disconnected" não se recuperou após o tempo de graça — tratando como peer desconectado.');
                        this.notifyStatusChange({ type: 'peer-disconnected' });
                    }
                }, DISCONNECTED_GRACE_MS);

            } else if (state === 'connected' || state === 'completed') {
                this.clearDisconnectGrace();
            }
        };

        if (this.role === 'sender') {
            this.dataChannel = this.peerConnection.createDataChannel('fileTransfer', { ordered: true });
            this.setupDataChannelHandlers();

            const offer = await this.peerConnection.createOffer();
            await this.peerConnection.setLocalDescription(offer);
            this.sendSignalingMessage({ type: 'offer', sdp: offer });
        } else {
            this.peerConnection.ondatachannel = (event) => {
                this.dataChannel = event.channel;
                this.setupDataChannelHandlers();
            };
        }
    }

    async sendChunk(chunk: ArrayBuffer): Promise<void> {
        if (this.usingFallback) {
            return this.sendChunkViaFallback(chunk);
        }

        if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
            throw new Error('Canal de dados não está aberto para envio.');
        }
        if (this.dataChannel.bufferedAmount > WebRtcConnectionService.MAX_BUFFERED_AMOUNT) {
            await this.waitForBufferDrain();
        }
        this.dataChannel.send(chunk);
    }

    sendMessage(data: unknown): void {
        if (this.usingFallback) {
            this.sendSignalingMessage({ type: 'fallback-message', payload: data });
            return;
        }

        if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
            throw new Error('Canal de dados não está aberto para envio.');
        }
        if (this.dataChannel.bufferedAmount > WebRtcConnectionService.MAX_BUFFERED_AMOUNT) {
            console.warn('[datachannel] enviando mensagem de controle com o buffer já congestionado:', this.dataChannel.bufferedAmount);
        }
        this.dataChannel.send(JSON.stringify(data));
    }

    onChunkReceived(callback: (chunk: ArrayBuffer) => void): void {
        this.onChunkReceivedCallback = callback;
    }

    onMessageReceived(callback: (data: any) => void): void {
        this.onMessageReceivedCallback = callback;
    }

    onConnectionStatusChange(callback: (event: ConnectionEvent) => void): void {
        this.onStatusChangeCallback = callback;
    }

    isChannelOpen(): boolean {
        if (this.usingFallback) {
            return this.socket?.readyState === WebSocket.OPEN;
        }
        return this.dataChannel?.readyState === 'open';
    }

    getMaxChunkSize(): number {
        // Fallback sempre é usado através do socket de sinalização, que
        // não tem essa restrição de mensagem do SCTP — pode usar o valor
        // padrão sem risco.
        if (this.usingFallback) {
            return WebRtcConnectionService.DEFAULT_CHUNK_SIZE;
        }

        const negotiated = this.peerConnection?.sctp?.maxMessageSize;
        if (!negotiated || !Number.isFinite(negotiated) || negotiated <= 0) {
            return WebRtcConnectionService.DEFAULT_CHUNK_SIZE;
        }

        // Deixa uma margem (90% do limite negociado) e nunca sai da faixa
        // [DEFAULT, MAX_SAFE] — evita tanto mandar grande demais quanto
        // desperdiçar performance à toa se o limite reportado for enorme.
        const withMargin = Math.floor(negotiated * 0.9);
        return Math.min(
            Math.max(withMargin, WebRtcConnectionService.DEFAULT_CHUNK_SIZE),
            WebRtcConnectionService.MAX_SAFE_CHUNK_SIZE
        );
    }

    disconnect(): void {
        this.intentionalClose = true;
        if (this.fallbackTimeoutId) clearTimeout(this.fallbackTimeoutId);
        if (this.reconnectTimeoutId) clearTimeout(this.reconnectTimeoutId);
        this.stopPing();
        this.stopPeriodicStats();
        this.clearDisconnectGrace();
        this.dataChannel?.close();
        this.peerConnection?.close();
        this.socket?.close();
        this.notifyStatusChange({ type: 'peer-disconnected' });
    }

    // --- Fallback via relay pelo servidor de sinalização -------------------

    private activateFallback(reason: string): void {
        if (this.usingFallback) return;
        this.usingFallback = true;
        if (this.fallbackTimeoutId) {
            clearTimeout(this.fallbackTimeoutId);
            this.fallbackTimeoutId = null;
        }
        console.warn(`[fallback] ativando modo de compatibilidade (motivo: ${reason}). Os dados vão passar pelo servidor de sinalização (só em trânsito, sem gravação em disco).`);
        this.notifyStatusChange({
            type: 'fallback-active',
            message: 'Conexão direta indisponível nessa rede. Usando modo de compatibilidade — mais lento, mas funciona.'
        });
    }

    private scheduleFallbackCheck(): void {
        if (this.fallbackTimeoutId || this.usingFallback) return;
        this.fallbackTimeoutId = setTimeout(() => {
            if (!this.isChannelOpen() && !this.usingFallback) {
                this.activateFallback('timeout-apos-negociacao');
            }
        }, FALLBACK_TRIGGER_MS);
    }

    private async sendChunkViaFallback(chunk: ArrayBuffer): Promise<void> {
        const payload = { type: 'fallback-chunk', data: arrayBufferToBase64(chunk) };

        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
            // Socket caiu ou está no meio de uma reconexão — enfileira em
            // vez de perder o chunk. Sai assim que a reconexão terminar
            // (mesma fila usada pelas mensagens de sinalização).
            console.warn('[fallback] socket indisponível no momento do envio — chunk enfileirado até reconectar.');
            this.outgoingQueue.push(payload);
            return;
        }

        if (this.socket.bufferedAmount > WebRtcConnectionService.MAX_BUFFERED_AMOUNT) {
            await this.waitForSocketDrain();
        }

        // Reconfirma depois de esperar — pode ter caído durante a espera.
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
            this.outgoingQueue.push(payload);
            return;
        }

        this.socket.send(JSON.stringify(payload));
    }

    private waitForSocketDrain(): Promise<void> {
        return new Promise((resolve) => {
            const check = () => {
                if (!this.socket || this.socket.readyState !== WebSocket.OPEN || this.socket.bufferedAmount <= WebRtcConnectionService.BUFFERED_AMOUNT_LOW_THRESHOLD) {
                    resolve();
                } else {
                    setTimeout(check, 50);
                }
            };
            check();
        });
    }

    // --- Sinalização ---------------------------------------------------

    private connectSignalingSocket(roomId: string, role: 'sender' | 'receiver'): Promise<void> {
        this.roomId = roomId;
        this.role = role;
        this.intentionalClose = false;
        return this.openSignalingSocket();
    }

    private openSignalingSocket(): Promise<void> {
        return new Promise((resolve, reject) => {
            const url = `${SIGNALING_WS_URL}?roomId=${encodeURIComponent(this.roomId)}&role=${this.role}`;
            console.log('[signaling] conectando em', url);
            const socket = new WebSocket(url);
            this.socket = socket;

            const timeoutId = setTimeout(() => {
                if (socket.readyState !== WebSocket.OPEN) {
                    console.error('[signaling] timeout esperando o socket abrir. readyState =', socket.readyState);
                    reject(new Error('Não foi possível conectar ao servidor de sinalização.'));
                }
            }, SOCKET_CONNECT_TIMEOUT_MS);

            socket.onopen = () => {
                console.log('[signaling] socket aberto');
                clearTimeout(timeoutId);
                this.reconnectAttempts = 0;
                this.startPing();
                for (const msg of this.outgoingQueue) socket.send(JSON.stringify(msg));
                this.outgoingQueue = [];
                resolve();
            };

            socket.onmessage = (event) => {
                let message: any;
                try {
                    message = JSON.parse(event.data);
                } catch (err) {
                    console.error('[signaling] mensagem inválida:', err);
                    return;
                }

                // Keepalive — não é sinalização nem dado, só mantém a
                // conexão viva pra proxies não derrubarem por "ociosidade".
                if (message.type === 'pong') return;

                // Mensagens do modo de compatibilidade não passam pela
                // negociação WebRTC — vão direto pros callbacks de dados.
                if (message.type === 'fallback-chunk') {
                    this.onChunkReceivedCallback?.(base64ToArrayBuffer(message.data));
                    return;
                }
                if (message.type === 'fallback-message') {
                    this.onMessageReceivedCallback?.(message.payload);
                    return;
                }

                console.log('[signaling] mensagem de sinalização recebida:', message.type);
                this.handleSignalingMessage(message);
            };

            socket.onerror = (err) => {
                console.error('[signaling] erro no socket:', err);
            };

            socket.onclose = (event) => {
                console.log('[signaling] socket fechado. code =', event.code, 'reason =', event.reason);
                this.stopPing();

                if (this.intentionalClose) return;

                // O socket caiu sem ter sido a gente que pediu — tenta
                // reconectar sozinho em vez de deixar a sessão morrer ali.
                // Offer/answer/DataChannel já negociados continuam válidos;
                // só o canal de sinalização precisa voltar.
                this.scheduleReconnect();
            };
        });
    }

    private scheduleReconnect(): void {
        if (this.reconnectAttempts >= WebRtcConnectionService.MAX_RECONNECT_ATTEMPTS) {
            console.error('[signaling] limite de tentativas de reconexão atingido, desistindo.');
            this.notifyStatusChange({
                type: 'connection-error',
                message: 'Conexão com o servidor de sinalização perdida e não foi possível reconectar.'
            });
            return;
        }

        const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 15000);
        this.reconnectAttempts++;
        console.warn(`[signaling] reconectando em ${delay}ms (tentativa ${this.reconnectAttempts}/${WebRtcConnectionService.MAX_RECONNECT_ATTEMPTS})`);

        this.reconnectTimeoutId = setTimeout(() => {
            this.openSignalingSocket().catch((err) => {
                console.error('[signaling] falha ao reconectar:', err);
            });
        }, delay);
    }

    private startPing(): void {
        this.stopPing();
        this.pingIntervalId = setInterval(() => {
            if (this.socket?.readyState === WebSocket.OPEN) {
                this.socket.send(JSON.stringify({ type: 'ping' }));
            }
        }, WebRtcConnectionService.PING_INTERVAL_MS);
    }

    private stopPing(): void {
        if (this.pingIntervalId) {
            clearInterval(this.pingIntervalId);
            this.pingIntervalId = null;
        }
    }

    private sendSignalingMessage(data: unknown): void {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify(data));
        } else {
            this.outgoingQueue.push(data);
        }
    }

    private async handleSignalingMessage(message: any): Promise<void> {
        if (!this.peerConnection) return;

        try {
            if (message.type === 'offer' && this.role === 'receiver') {
                await this.peerConnection.setRemoteDescription(new RTCSessionDescription(message.sdp));
                this.remoteDescriptionSet = true;
                await this.flushPendingCandidates();
                this.scheduleFallbackCheck();

                const answer = await this.peerConnection.createAnswer();
                await this.peerConnection.setLocalDescription(answer);
                this.sendSignalingMessage({ type: 'answer', sdp: answer });

            } else if (message.type === 'answer' && this.role === 'sender') {
                await this.peerConnection.setRemoteDescription(new RTCSessionDescription(message.sdp));
                this.remoteDescriptionSet = true;
                await this.flushPendingCandidates();
                this.scheduleFallbackCheck();

            } else if (message.type === 'candidate') {
                console.log(`[ice] candidato remoto: type=${message.candidate?.type} protocol=${message.candidate?.protocol}`);
                if (this.remoteDescriptionSet) {
                    await this.peerConnection.addIceCandidate(new RTCIceCandidate(message.candidate));
                } else {
                    // Candidato chegou antes da SDP remota ser aplicada —
                    // guarda pra aplicar depois (evita descartar candidatos
                    // válidos, um dos motivos mais comuns de falha "só entre
                    // redes diferentes").
                    this.pendingCandidates.push(message.candidate);
                }
            }
        } catch (error) {
            console.error('[signaling] falha ao processar mensagem:', error);
            this.notifyStatusChange({ type: 'connection-error', message: 'Falha no aperto de mão da sinalização.' });
        }
    }

    private async flushPendingCandidates(): Promise<void> {
        const candidates = this.pendingCandidates;
        this.pendingCandidates = [];
        for (const candidate of candidates) {
            try {
                await this.peerConnection?.addIceCandidate(new RTCIceCandidate(candidate));
            } catch (err) {
                console.error('Erro ao aplicar ICE candidate pendente:', err);
            }
        }
    }

    private clearDisconnectGrace(): void {
        if (this.disconnectGraceTimeoutId) {
            clearTimeout(this.disconnectGraceTimeoutId);
            this.disconnectGraceTimeoutId = null;
        }
    }

    // --- Diagnóstico -----------------------------------------------------

    // Loga o par de candidatos, RTT e bytes trocados periodicamente enquanto
    // o canal está aberto — dá pra acompanhar no console se a taxa está
    // caindo, se trocou de candidato, se o RTT está subindo (sinal de
    // congestionamento no relay TURN), em vez de só ver um snapshot único.
    private startPeriodicStats(): void {
        this.stopPeriodicStats();
        this.periodicStatsIntervalId = setInterval(() => {
            this.logConnectionStats('periodico');
        }, WebRtcConnectionService.PERIODIC_STATS_INTERVAL_MS);
    }

    private stopPeriodicStats(): void {
        if (this.periodicStatsIntervalId) {
            clearInterval(this.periodicStatsIntervalId);
            this.periodicStatsIntervalId = null;
        }
    }

    // Dump do par de candidatos realmente em uso (host/srflx/relay), RTT e
    // bytes trocados. É a forma mais confiável de confirmar se a negociação
    // "deu certo" só no papel (signalingState estável) mas sem fluxo real
    // de dados — ou de ver se acabou usando relay TURN (esperado em redes
    // restritivas) e com que latência.
    private async logConnectionStats(context: string): Promise<void> {
        if (!this.peerConnection) return;
        try {
            const stats = await this.peerConnection.getStats();
            let selectedPair: any = null;
            stats.forEach((report) => {
                if (report.type === 'candidate-pair' && report.state === 'succeeded' && (report.nominated ?? true)) {
                    selectedPair = report;
                }
            });

            if (!selectedPair) {
                console.warn(`[stats:${context}] nenhum par de candidatos "succeeded" encontrado — a negociação pode ter "terminado" sem nunca ter existido fluxo de dados real.`);
                return;
            }

            const local = stats.get(selectedPair.localCandidateId);
            const remote = stats.get(selectedPair.remoteCandidateId);

            console.log(`[stats:${context}] par selecionado:`, {
                localType: local?.candidateType,
                remoteType: remote?.candidateType,
                protocol: local?.protocol,
                rttMs: selectedPair.currentRoundTripTime ? Math.round(selectedPair.currentRoundTripTime * 1000) : null,
                bytesSent: selectedPair.bytesSent,
                bytesReceived: selectedPair.bytesReceived
            });
        } catch (err) {
            console.error(`[stats:${context}] erro ao obter estatísticas:`, err);
        }
    }

    private waitForBufferDrain(): Promise<void> {
        return new Promise((resolve, reject) => {
            const dc = this.dataChannel;
            if (!dc) return resolve();

            dc.bufferedAmountLowThreshold = WebRtcConnectionService.BUFFERED_AMOUNT_LOW_THRESHOLD;

            let lastBufferedAmount = dc.bufferedAmount;
            let lastProgressAt = Date.now();
            console.log(`[datachannel] pausado — buffer em ${(lastBufferedAmount / 1024).toFixed(0)}KB, esperando cair até ${(WebRtcConnectionService.BUFFERED_AMOUNT_LOW_THRESHOLD / 1024).toFixed(0)}KB...`);

            const cleanup = () => {
                dc.removeEventListener('bufferedamountlow', onLow);
                clearInterval(stallCheckId);
            };

            const onLow = () => {
                console.log('[datachannel] buffer esvaziado, retomando envio.');
                cleanup();
                resolve();
            };
            dc.addEventListener('bufferedamountlow', onLow);

            const stallCheckId = setInterval(() => {
                const current = dc.bufferedAmount;

                // Log a cada checagem — dá visibilidade real se está
                // drenando (mesmo que devagar), oscilando, ou parado de vez.
                console.log(`[datachannel] buffer atual: ${(current / 1024).toFixed(0)}KB (${Date.now() - lastProgressAt}ms sem progresso)`);

                if (current < lastBufferedAmount) {
                    // Drenando, mesmo que devagar (relay TURN costuma ser
                    // assim) — continua esperando normalmente.
                    lastBufferedAmount = current;
                    lastProgressAt = Date.now();
                    return;
                }

                if (Date.now() - lastProgressAt > WebRtcConnectionService.BUFFER_STALL_TIMEOUT_MS) {
                    cleanup();
                    console.error(`[datachannel] buffer sem nenhum progresso há mais de ${WebRtcConnectionService.BUFFER_STALL_TIMEOUT_MS / 1000}s — canal realmente travado.`);
                    this.logConnectionStats('buffer-stall');
                    reject(new Error('Canal de dados travado — sem progresso no envio.'));
                }
            }, WebRtcConnectionService.BUFFER_STALL_CHECK_INTERVAL_MS);
        });
    }

    private setupDataChannelHandlers(): void {
        if (!this.dataChannel) return;

        this.dataChannel.binaryType = 'arraybuffer';

        this.dataChannel.onopen = () => {
            if (this.fallbackTimeoutId) {
                clearTimeout(this.fallbackTimeoutId);
                this.fallbackTimeoutId = null;
            }
            console.log('[datachannel] aberto — conexão P2P direta confirmada.');
            console.log('[datachannel] SCTP maxMessageSize negociado:', this.peerConnection?.sctp?.maxMessageSize, '→ chunk size escolhido:', this.getMaxChunkSize());
            this.logConnectionStats('datachannel-open');
            this.startPeriodicStats();
            this.notifyStatusChange({ type: 'peer-connected' });
        };

        this.dataChannel.onclose = () => {
            console.log('[datachannel] fechado');
            this.stopPeriodicStats();
            this.notifyStatusChange({ type: 'peer-disconnected' });
        };

        this.dataChannel.onerror = (event) => {
            console.error('[datachannel] erro:', event);
            this.notifyStatusChange({ type: 'connection-error', message: 'Erro no canal de dados WebRTC.' });
        };

        this.dataChannel.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
                this.onChunkReceivedCallback?.(event.data);
                return;
            }
            if (typeof event.data === 'string') {
                try {
                    this.onMessageReceivedCallback?.(JSON.parse(event.data));
                } catch {
                    // mensagem de controle malformada — ignora
                }
            }
        };
    }

    private notifyStatusChange(event: ConnectionEvent): void {
        this.onStatusChangeCallback?.(event);
    }
}
