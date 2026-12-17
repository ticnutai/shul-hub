import { QRCodeSVG } from 'qrcode.react';
import { FOOT_STRIP, SIGNATURE_LOGOS, dialLink, type TvSignature as Signature } from './signature';
import { useFootColour } from './stripColour';

/**
 * The synagogue's signature over every page of the board (signature.ts):
 * "בס״ד" in the top corner on the right, the logo under it, and the rabbi's
 * card at the foot with a code to scan - a dark plaque edged in gold, so it
 * reads on parchment, on stone and on velvet alike. It stands over the page
 * and under the reminders.
 */
export function TvSignature({ signature: s, cardInPage = false, strip = false, backdrop = null }: { signature: Signature; cardInPage?: boolean; strip?: boolean; backdrop?: string | null }) {
  // The strip's ground: the page's own colour, plain (stripColour.ts).
  const ground = useFootColour(strip && !cardInPage && s.enabled ? backdrop : null);
  if (!s.enabled) return null;
  const light = ground ? lightness(ground) > 150 : false;
  // The strip along the foot: the page above it was made shorter for it (TvBoard), so it covers nothing.
  const foot = strip && !cardInPage ? (
    <div className={`tv-signature-strip${light ? " is-light" : ""}`} data-testid="tv-signature-strip" data-ground={ground ?? undefined} style={{ height: `${FOOT_STRIP}%`, ...(ground ? { backgroundColor: ground } : {}) }}>
      <RabbiCard signature={s} height={FOOT_STRIP * 0.94} width={100} />
    </div>
  ) : null;
  if (strip) s = { ...s, card: false };
  // The page has a place of its own for the card (RabbiCard): not one more floating over it.
  if (cardInPage) s = { ...s, card: false };
  const dial = s.card ? dialLink(s.phone) : null;
  return (
    <div className="tv-signature" data-testid="tv-signature">
      {foot}
      {(s.bsd || s.logo) && (
        <div className={`tv-signature-corner${light ? " is-light" : ""}`}>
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

/**
 * The rabbi's card set into a page (the "rabbiCard" part), where the kit has a
 * place for it - the plaque at the foot of "כחול מפורט" (the gabbai,
 * 7.12.2026: "as much a part of the background as it can be"): no plaque of
 * its own, the words in gold and white on the picture, the code to scan beside
 * them. A page that has one carries no floating card (TvBoard).
 */
export function RabbiCard({ signature: s, height, width = 0 }: { signature?: Signature; height: number; width?: number }) {
  if (!s?.enabled || !s.card || !(s.name || s.phone)) return null;
  const dial = dialLink(s.phone);
  const h = (k: number) => `${(height * k).toFixed(2)}cqh`;
  // A long low place (a strip along the foot): all on one line, the code beside it.
  if ((width * 16) / (height * 9) > 6) {
    return (
      <div className="tv-rabbi-card is-row" data-content-binding="rabbiCard" data-testid="rabbi-card" dir="rtl" style={{ gap: h(0.3) }}>
        <div className="tv-rabbi-card-words" style={{ flexDirection: 'row', alignItems: 'baseline', gap: h(0.24) }}>
          {s.topic && <span className="tv-signature-topic" style={{ fontSize: h(0.34) }}>{s.topic}:</span>}
          {s.name && <span className="tv-signature-name" style={{ fontSize: h(0.46) }}>{s.name}</span>}
          {s.phone && <span className="tv-signature-phone" dir="ltr" style={{ fontSize: h(0.4) }}>{s.phone}</span>}
        </div>
        {dial && (
          <div className="tv-rabbi-card-qr" data-dial={dial} style={{ width: h(0.86), height: h(0.86), padding: h(0.05) }}>
            <QRCodeSVG value={dial} level="M" marginSize={0} bgColor="#ffffff" fgColor="#10204a" style={{ width: '100%', height: '100%', display: 'block' }} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="tv-rabbi-card" data-content-binding="rabbiCard" data-testid="rabbi-card" dir="rtl" style={{ gap: h(0.32) }}>
      <div className="tv-rabbi-card-words">
        {s.topic && <span className="tv-signature-topic" style={{ fontSize: h(0.21) }}>{s.topic}</span>}
        {s.name && <span className="tv-signature-name" style={{ fontSize: h(0.3) }}>{s.name}</span>}
        {s.phone && (
          <span className="tv-signature-phone" dir="ltr" style={{ fontSize: h(0.24) }}>
            <svg viewBox="0 0 24 24" aria-hidden className="tv-signature-phone-icon" style={{ width: h(0.2), height: h(0.2) }}>
              <path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
            </svg>
            {s.phone}
          </span>
        )}
      </div>
      {dial && (
        <div className="tv-rabbi-card-qr" data-dial={dial} style={{ width: h(0.82), height: h(0.82) }}>
          <QRCodeSVG value={dial} level="M" marginSize={0} bgColor="#ffffff" fgColor="#10204a" style={{ width: '100%', height: '100%', display: 'block' }} />
        </div>
      )}
    </div>
  );
}

/** How light a colour ("rgb(r, g, b)") is, 0-255. */
function lightness(rgb: string): number {
  const [r, g, b] = (rgb.match(/\d+/g) ?? ['0', '0', '0']).map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}
