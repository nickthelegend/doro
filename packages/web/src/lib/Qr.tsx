import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function Qr({ text, size = 280, ecc = 'L' }: { text: string; size?: number; ecc?: 'L' | 'M' | 'Q' | 'H' }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toString(text, { type: 'svg', errorCorrectionLevel: ecc, margin: 1 }).then((s) => live && setSvg(s));
    return () => {
      live = false;
    };
  }, [text, ecc]);
  return <div className="qr" data-code={text} style={{ width: size, maxWidth: '100%' }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
