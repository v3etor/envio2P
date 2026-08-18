import React from 'react';
import { File, Download, Loader2, CheckCircle, X } from 'lucide-react';
import { Toaster } from 'sonner';
import { useP2PReceiver, type ReceivedFileEntry } from '../../hooks/useP2PReceiver';

interface ReceiverCardProps {
  roomId: string;
}

// Cartão grande e visual — usado quando só existe 1 arquivo (o caso mais
// comum). Fila de verdade (2+ itens) usa a lista compacta mais abaixo.
const SingleFileCard: React.FC<{ entry: ReceivedFileEntry; progress: number; onDownload: () => void }> = ({ entry, progress, onDownload }) => {
  if (entry.status === 'receiving') {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3 border p-3.5 rounded-2xl border-zinc-800 bg-zinc-950-custom/60">
          <div className="p-2.5 rounded-xl bg-orange-500/10 text-orange-500">
            <File className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-zinc-200 truncate">{entry.meta.name}</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">{(entry.meta.size / (1024 * 1024)).toFixed(2)} MB</p>
          </div>
        </div>

        <div className="border p-4 rounded-2xl space-y-3 border-zinc-800 bg-zinc-950-custom/40">
          <div className="flex justify-between text-xs font-medium text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-orange-500" />
              {progress === 0 ? 'Preparando...' : 'Baixando via P2P...'}
            </span>
            <span className="text-orange-500 font-bold">{progress === 0 ? '' : `${progress}%`}</span>
          </div>
          <div className="w-full rounded-full h-1 bg-zinc-800">
            <div style={{ width: `${progress}%` }} className="h-full bg-orange-500 transition-all duration-300" />
          </div>
        </div>
      </div>
    );
  }

  if (entry.status === 'ready') {
    return (
      <div className="w-full aspect-square border rounded-2xl flex flex-col items-center justify-center p-6 text-center border-zinc-800 bg-zinc-950-custom/20">
        <div className="p-4 rounded-full mb-4 bg-orange-500/10 text-orange-500">
          <Download className="w-8 h-8" />
        </div>
        <p className="font-semibold text-zinc-100 text-sm">Arquivo pronto!</p>
        <p className="text-xs text-zinc-500 mt-1 truncate max-w-[220px] font-mono">{entry.meta.name}</p>
        <p className="text-[11px] text-zinc-600 mt-0.5">{(entry.meta.size / (1024 * 1024)).toFixed(2)} MB</p>

        <button
          onClick={onDownload}
          className="w-full py-2.5 rounded-xl text-xs font-semibold text-white bg-orange-500 hover:bg-orange-600 transition-colors flex items-center justify-center gap-1.5 mt-5 cursor-pointer"
        >
          <Download size={14} /> Baixar agora
        </button>
      </div>
    );
  }

  // status === 'downloaded'
  return (
    <div className="w-full aspect-square border rounded-2xl flex flex-col items-center justify-center p-6 text-center border-zinc-800 bg-zinc-950-custom/20">
      <div className="p-4 rounded-full mb-4 bg-emerald-500/10 text-emerald-500">
        <CheckCircle className="w-8 h-8" />
      </div>
      <p className="font-semibold text-zinc-100 text-sm">Salvo no seu computador!</p>
      <p className="text-xs text-zinc-500 mt-1 truncate max-w-[220px] font-mono">{entry.meta.name}</p>
    </div>
  );
};

export const ReceiverCard: React.FC<ReceiverCardProps> = ({ roomId }) => {
  const { files, currentProgress, isWaitingForFirstFile, readyCount, downloadFile, downloadAllReady, dismissFile } = useP2PReceiver(roomId);

  return (
    <div className="w-full max-w-md rounded-3xl p-5 shadow-2xl mx-auto text-left border border-zinc-800 bg-zinc-900-custom/50">
      <Toaster position="top-right" richColors theme="dark" />

      <h2 className="text-xs font-semibold text-zinc-500 mb-4 uppercase tracking-wide text-center">Canal P2P</h2>

      {isWaitingForFirstFile && (
        <div className="w-full aspect-square border rounded-2xl flex flex-col items-center justify-center p-6 text-center border-zinc-800 bg-zinc-950-custom/40">
          <div className="p-4 rounded-full mb-4 bg-transparent text-orange-500">
            <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
          </div>
          <p className="font-medium text-zinc-200 text-sm">Aguardando transferência de arquivo...</p>
          <p className="text-xs text-zinc-500 mt-1.5">Sala ativa: <span className="text-orange-500 font-mono">{roomId}</span></p>
        </div>
      )}

      {files.length === 1 && (
        <SingleFileCard entry={files[0]} progress={currentProgress} onDownload={() => downloadFile(files[0].id)} />
      )}

      {files.length > 1 && (
        <div className="space-y-3">
          <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
            {files.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2.5 border p-2.5 rounded-xl border-zinc-800 bg-zinc-950-custom/60">
                <div className="p-2 rounded-lg bg-orange-500/10 text-orange-500 shrink-0">
                  {entry.status === 'downloaded' ? <CheckCircle size={16} className="text-emerald-500" /> : <File size={16} />}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-zinc-200 truncate">{entry.meta.name}</p>
                  {entry.status === 'receiving' && (
                    <div className="mt-1 flex items-center gap-1.5">
                      <div className="flex-1 h-1 rounded-full bg-zinc-800 overflow-hidden">
                        <div style={{ width: `${currentProgress}%` }} className="h-full bg-orange-500 transition-all duration-300" />
                      </div>
                      <span className="text-[10px] text-orange-500 font-semibold shrink-0">
                        {currentProgress === 0 ? 'preparando...' : `${currentProgress}%`}
                      </span>
                    </div>
                  )}
                  {entry.status !== 'receiving' && (
                    <p className="text-[11px] text-zinc-500 mt-0.5">{(entry.meta.size / (1024 * 1024)).toFixed(2)} MB</p>
                  )}
                </div>

                {entry.status === 'ready' && (
                  <button
                    onClick={() => downloadFile(entry.id)}
                    className="p-2 text-white rounded-lg transition-colors flex items-center justify-center shrink-0 cursor-pointer bg-orange-500 hover:bg-orange-600"
                    aria-label={`Baixar ${entry.meta.name}`}
                  >
                    <Download size={14} />
                  </button>
                )}
                {entry.status === 'downloaded' && (
                  <button
                    onClick={() => dismissFile(entry.id)}
                    className="p-2 rounded-lg transition-colors flex items-center justify-center shrink-0 cursor-pointer text-zinc-500 hover:text-red-400 hover:bg-zinc-800"
                    aria-label={`Remover ${entry.meta.name} da lista`}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          {readyCount > 1 && (
            <button
              onClick={downloadAllReady}
              className="w-full py-2.5 rounded-xl text-xs font-semibold text-white bg-orange-500 hover:bg-orange-600 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download size={14} /> Baixar todos ({readyCount})
            </button>
          )}
        </div>
      )}
    </div>
  );
};
