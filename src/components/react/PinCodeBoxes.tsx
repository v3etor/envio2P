import React, { useRef, useState } from 'react';

interface PinCodeBoxesProps {
  value: string;
  length?: number;
  editable?: boolean;
  onChange?: (value: string) => void;
  onComplete?: (value: string) => void;
  autoFocus?: boolean;
}

function toDigitsArray(raw: string, length: number): string[] {
  const clean = raw.replace(/[^0-9]/g, '').slice(0, length).split('');
  while (clean.length < length) clean.push('');
  return clean;
}

/**
 * 4 caixas destacadas pra mostrar OU digitar um código curto.
 *
 * Modo exibição (editable=false): renderiza direto a partir de `value` a
 * cada render — sem estado próprio, não tem por que ter.
 *
 * Modo edição (editable=true): o estado das caixas é interno e só é
 * semeado UMA VEZ a partir de `value` no início. Depois disso, NUNCA
 * resincroniza a partir da prop — isso é proposital. `value` muda como eco
 * do nosso próprio `onChange` (o pai guarda o que digitamos e devolve como
 * prop), e tentar resincronizar a cada mudança de prop cria um loop: o
 * último dígito digitado podia ser apagado por um efeito reagindo a um
 * valor de prop ainda desatualizado, bem no meio da digitação.
 */
export const PinCodeBoxes: React.FC<PinCodeBoxesProps> = ({
  value,
  length = 4,
  editable = false,
  onChange,
  onComplete,
  autoFocus = false
}) => {
  if (!editable) {
    const chars = toDigitsArray(value, length);
    return (
      <div className="flex gap-2 justify-center">
        {chars.map((char, i) => (
          <div
            key={i}
            className="w-11 h-14 flex items-center justify-center text-xl font-bold font-mono rounded-xl border-2 border-orange-500/40 bg-orange-500/5 text-orange-400"
          >
            {char}
          </div>
        ))}
      </div>
    );
  }

  return <EditablePinCodeBoxes value={value} length={length} onChange={onChange} onComplete={onComplete} autoFocus={autoFocus} />;
};

const EditablePinCodeBoxes: React.FC<Omit<PinCodeBoxesProps, 'editable'>> = ({
  value,
  length = 4,
  onChange,
  onComplete,
  autoFocus
}) => {
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [digits, setDigits] = useState<string[]>(() => toDigitsArray(value, length));
  const completedValueRef = useRef<string | null>(null);

  const applyDigits = (nextDigits: string[]) => {
    const joined = nextDigits.join('');
    onChange?.(joined);

    const isComplete = nextDigits.every((d) => d !== '');
    if (isComplete && completedValueRef.current !== joined) {
      completedValueRef.current = joined;
      onComplete?.(joined);
    } else if (!isComplete) {
      completedValueRef.current = null;
    }
  };

  const handleChange = (index: number, raw: string) => {
    const typed = raw.replace(/[^0-9]/g, '');

    setDigits((prev) => {
      const next = [...prev];

      if (!typed) {
        next[index] = '';
        applyDigits(next);
        return next;
      }

      let cursor = index;
      for (const char of typed) {
        if (cursor >= length) break;
        next[cursor] = char;
        cursor++;
      }
      applyDigits(next);

      const focusIndex = Math.min(cursor, length - 1);
      requestAnimationFrame(() => inputRefs.current[focusIndex]?.focus());

      return next;
    });
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && digits[index] === '' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '').slice(0, length);
    if (!pasted) return;
    e.preventDefault();
    const next = toDigitsArray(pasted, length);
    setDigits(next);
    applyDigits(next);
    inputRefs.current[Math.min(pasted.length, length - 1)]?.focus();
  };

  return (
    <div className="flex gap-2 justify-center">
      {digits.map((char, i) => (
        <input
          key={i}
          ref={(el) => { inputRefs.current[i] = el; }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          // Propositalmente NÃO é maxLength={1}: com 1, alguns teclados
          // mobile truncam um caractere extra ANTES do onChange disparar.
          maxLength={length}
          autoFocus={autoFocus && i === 0}
          value={char}
          onChange={(e) => handleChange(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onPaste={handlePaste}
          className="w-11 h-14 text-center text-xl font-bold font-mono rounded-xl border-2 border-line bg-surface-2 text-orange-400 outline-none focus:border-orange-500 transition-colors"
        />
      ))}
    </div>
  );
};
