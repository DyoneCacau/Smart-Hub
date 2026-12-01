import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/roomRental';

export function PixCharge({
  payload,
  amount,
  title = 'Pix da academia',
}: {
  payload: string;
  amount: number;
  title?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancel = false;
    void import('qrcode').then((qr) =>
      qr.toDataURL(payload, { margin: 1, width: 220 }).then((url) => {
        if (!cancel) setSrc(url);
      })
    );
    return () => {
      cancel = true;
    };
  }, [payload]);

  return (
    <div className="space-y-3">
      <p className="font-medium">
        {title} · {formatMoney(amount)}
      </p>
      {src ? <img src={src} alt="QR Code do Pix" className="mx-auto h-44 w-44" /> : null}
      <p className="break-all text-xs text-muted-foreground">{payload}</p>
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full"
        onClick={() => {
          void navigator.clipboard?.writeText(payload).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        {copied ? 'Pix copiado' : 'Copiar Pix'}
      </Button>
    </div>
  );
}
