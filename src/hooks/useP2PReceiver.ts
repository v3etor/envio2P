import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { WebRtcConnectionService } from '../infrastructure/network/WebRtcConnectionService';
import { FileTransferService } from '../core/use-cases/FileTransferService';
import type { FileMetadata } from '../core/interfaces/IFileTransferService';

const fileTransferService = new FileTransferService();

// Intervalo entre cada download disparado pelo "Baixar todos". Navegadores
// (Chrome principalmente) tratam vários downloads acionados no mesmo
// instante como suspeitos e bloqueiam depois do primeiro — espaçando um
// pouco, cada clique fica mais parecido com uma ação distinta.
const BULK_DOWNLOAD_STAGGER_MS = 400;

export type ReceivedFileStatus = 'receiving' | 'ready' | 'downloaded';

export interface ReceivedFileEntry {
  id: string;
  meta: FileMetadata;
  blob: Blob | null; // null enquanto ainda está chegando, ou depois de baixado (liberado da memória)
  status: ReceivedFileStatus;
}

/**
 * Dono da conexão WebRTC do lado do destinatário. Diferente da versão
 * anterior, guarda TODOS os arquivos recebidos numa fila (`files`) — antes
 * só existia uma variável única pro "arquivo pronto pra baixar", e cada
 * arquivo novo sobrescrevia o anterior antes do usuário conseguir baixar,
 * perdendo tudo menos o último.
 */
export function useP2PReceiver(roomId: string) {
  const [files, setFiles] = useState<ReceivedFileEntry[]>([]);
  const [currentProgress, setCurrentProgress] = useState(0);
  const [isWaitingForFirstFile, setIsWaitingForFirstFile] = useState(true);

  const filesRef = useRef<ReceivedFileEntry[]>([]);
  const activeHandlerRef = useRef<{ handleChunk: (chunk: ArrayBuffer) => void } | null>(null);
  const idCounterRef = useRef(0);

  const syncFiles = () => setFiles([...filesRef.current]);

  useEffect(() => {
    if (!roomId) return;

    const connection = new WebRtcConnectionService();

    connection.onConnectionStatusChange((event) => {
      if (event.type === 'connection-error') {
        toast.error(event.message || 'Erro na conexão P2P.');
      } else if (event.type === 'fallback-active') {
        toast.warning(event.message || 'Usando modo de compatibilidade — mais lento, mas funciona.');
      } else if (event.type === 'peer-disconnected') {
        toast.info('O remetente saiu da sala.');
      }
    });

    connection.onMessageReceived((data: any) => {
      if (data?.kind === 'file-meta') {
        const meta: FileMetadata = {
          name: data.name,
          size: data.size,
          type: data.mime || 'application/octet-stream'
        };

        const id = `r${idCounterRef.current++}`;
        filesRef.current = [...filesRef.current, { id, meta, blob: null, status: 'receiving' }];
        syncFiles();
        setCurrentProgress(0);
        setIsWaitingForFirstFile(false);
        toast.info(`Recebendo "${meta.name}"...`);

        activeHandlerRef.current = fileTransferService.receiveAndAssembleFile(
          meta,
          (p) => setCurrentProgress(p.percentage),
          (blob) => {
            filesRef.current = filesRef.current.map((f) =>
              f.id === id ? { ...f, blob, status: 'ready' as const } : f
            );
            syncFiles();
            toast.success(`"${meta.name}" pronto para baixar.`);
          }
        );
      }
    });

    connection.onChunkReceived((chunk: ArrayBuffer) => {
      activeHandlerRef.current?.handleChunk(chunk);
    });

    connection.joinRoom(roomId, 'receiver').catch((err) => {
      console.error(err);
      toast.error('Não foi possível conectar à sala.');
    });

    return () => {
      connection.disconnect();
    };
  }, [roomId]);

  const downloadFile = (id: string) => {
    const entry = filesRef.current.find((f) => f.id === id);
    if (!entry || !entry.blob) return;

    const url = URL.createObjectURL(entry.blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = entry.meta.name;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);

    // Solta a referência do Blob assim que baixado — evita acumular vários
    // arquivos grandes na memória do navegador ao mesmo tempo.
    filesRef.current = filesRef.current.map((f) =>
      f.id === id ? { ...f, blob: null, status: 'downloaded' as const } : f
    );
    syncFiles();
    toast.success(`"${entry.meta.name}" salvo com sucesso!`);
  };

  const dismissFile = (id: string) => {
    filesRef.current = filesRef.current.filter((f) => f.id !== id);
    syncFiles();
  };

  // Dispara os downloads em sequência, com um pequeno intervalo entre eles
  // (em vez de todos no mesmo instante) — dá pro navegador tratar cada um
  // como uma ação própria em vez de bloquear como "múltiplos downloads
  // automáticos" depois do primeiro.
  const downloadAllReady = () => {
    const readyFiles = filesRef.current.filter((f) => f.status === 'ready');
    if (readyFiles.length === 0) return;

    if (readyFiles.length > 1) {
      toast.info('Se o navegador perguntar, permita "vários downloads" pra baixar tudo de uma vez.');
    }

    readyFiles.forEach((entry, index) => {
      setTimeout(() => downloadFile(entry.id), index * BULK_DOWNLOAD_STAGGER_MS);
    });
  };

  const readyCount = files.filter((f) => f.status === 'ready').length;

  return {
    files,
    currentProgress,
    isWaitingForFirstFile,
    readyCount,
    downloadFile,
    downloadAllReady,
    dismissFile
  };
}
