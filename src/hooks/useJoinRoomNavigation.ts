import { useCallback, useState } from 'react';
import { toast } from 'sonner';

/**
 * Estado do campo "já tem um código de sala?" e a navegação para /sala/:id.
 */
export function useJoinRoomNavigation() {
  const [code, setCode] = useState('');

  // Aceita um código explícito opcional. Necessário porque quando o
  // PinCodeBoxes completa o 4º dígito, ele chama onChange (atualiza o
  // estado `code`) e onComplete em sequência, no mesmo instante síncrono —
  // se `join()` lesse `code` do estado, pegaria o valor de ANTES desse
  // dígito (o React ainda não tinha processado o re-render com o valor
  // novo). Passando o valor direto, não depende de esperar esse ciclo.
  const join = useCallback((explicitCode?: string) => {
    const trimmed = (explicitCode ?? code).trim().toLowerCase();
    if (!trimmed) {
      toast.error('Digite o código da sala.');
      return;
    }
    window.location.href = `/sala/${encodeURIComponent(trimmed)}`;
  }, [code]);

  return { code, setCode, join };
}
