'use client';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useLang } from '@/lib/language';

/** How the camera picture is tried in turn: size and angle. */
const views = [[1, 0], [0.7, 0], [1, 0.35], [0.5, 0], [0.8, 0.12]];

/** Reads one barcode or QR code with the camera. The camera needs https (or localhost). */
export default function CodeScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let over = false, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { over = true; clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); };
    void (async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
        if (over) return stop();
        const view = video.current!, canvas = document.createElement('canvas'), reader = new BrowserMultiFormatReader();
        view.srcObject = stream; await view.play();
        let turn = 0;
        const look = () => {
          if (over) return;
          if (view.videoWidth) {
            // The reader misses about one code in ten in a single picture, so each picture is also tried smaller or turned.
            const [scale, angle] = views[turn++ % views.length];
            const draw = canvas.getContext('2d', { willReadFrequently: true })!;
            canvas.width = view.videoWidth * scale; canvas.height = view.videoHeight * scale;
            draw.fillStyle = '#fff'; draw.fillRect(0, 0, canvas.width, canvas.height);
            draw.translate(canvas.width / 2, canvas.height / 2); draw.rotate(angle); draw.scale(scale, scale);
            draw.drawImage(view, -view.videoWidth / 2, -view.videoHeight / 2);
            try { const code = reader.decodeFromCanvas(canvas).getText(); stop(); return onCode(code); } catch { /* no code in this picture */ }
          }
          timer = setTimeout(look, 120);
        };
        look();
      } catch { if (!over) { stop(); setFailed(true); } }
    })();
    return stop;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="modal-backdrop scanner-backdrop" onClick={onClose}><div className="modal scanner" role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}>
    <div className="modal-head"><h2>{sq ? 'Skano kodin' : 'Scan the code'}</h2><button type="button" className="icon-btn" aria-label={sq ? 'Mbyll' : 'Close'} onClick={onClose}><X /></button></div>
    {failed ? <p role="alert" className="form-error">{sq ? 'Kamera nuk u hap. Lejoni kamerën në shfletues dhe provoni përsëri.' : 'The camera did not open. Allow the camera in the browser and try again.'}</p>
      : <><video ref={video} muted playsInline /><p>{sq ? 'Mbajeni barkodin përpara kamerës.' : 'Hold the barcode in front of the camera.'}</p></>}
  </div></div>;
}
