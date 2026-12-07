import { QRCodeSVG } from 'qrcode.react';
import { SIGNATURE_LOGOS, dialLink, type TvSignature as Signature } from './signature';

/**
 * The synagogue's signature over every page of the board (signature.ts):
 * "בס״ד" in the top corner on the right, the logo under it, and the rabbi's
 * card at the foot with a code to scan - a dark plaque edged in gold, so it
 * reads on parchment, on stone and on velvet alike. It stands over the page
 * and under the reminders.
 */
export function TvSignature({ signature: s }: { signature: Signature }) {
  if (!s.enabled) return null;
  const dial = s.card ? dialLink(s.phone) : null;
  return (
    <div className="tv-signature" data-testid="tv-signature">
      {(s.bsd || s.logo) && (
        <div className="tv-signature-corner">
          {s.bsd && <span className="tv-signature-bsd" data-testid="tv-signature-bsd">בס״ד</span>}
          {s.logo && <img className="tv-signature-logo" data-testid="tv-signature-logo" src={s.logo} alt={SIGNATURE_LOGOS.find((l) => l.url === s.logo)?.name ?? "לוגו"} decoding="async" />}
        </div>
      )}
      {s.card && (s.name || s.phone) && (
        <div className="tv-signature-card" data-place={s.cardPlace} data-testid="tv-signature-card" dir="rtl">
          <div className="tv-signature-words">
            {s.topic && <span className="tv-signature-topic">{s.topic}</span>}
            {s.name && <span className="tv-signature-name">{s.name}</span>}
            {s.phone && (
              <span className="tv-signature-phone" dir="ltr">
                <svg viewBox="0 0 24 24" aria-hidden className="tv-signature-phone-icon">
                  <path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
                </svg>
                {s.phone}
              </span>
            )}
          </div>
          {dial && (
            <div className="tv-signature-qr" data-testid="tv-signature-qr" data-dial={dial}>
              <QRCodeSVG value={dial} level="M" marginSize={0} bgColor="#ffffff" fgColor="#10204a" style={{ width: '100%', height: '100%', display: 'block' }} />
              <span className="tv-signature-scan">סרקו לחיוג</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
