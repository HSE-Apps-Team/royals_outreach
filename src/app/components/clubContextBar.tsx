// Fixed bar at the top of the club panel naming the current club.

import "../css/club-context-bar.css";

type ClubContextBarProps = {
  clubName: string;
  /** The club's logo URL; no logo shows the club's initial instead. */
  logoSrc?: string | null;
};

/** "Nat Hon Soc" -> "Nat Hon Soc's", "Mathletes" -> "Mathletes'" */
const possessive = (name: string) =>
  /s$/i.test(name) ? `${name}’` : `${name}’s`;

/** Band across the top of the Club Executive Panel naming the club being managed. */
export default function ClubContextBar({
  clubName,
  logoSrc,
}: ClubContextBarProps) {
  return (
    <>
      <div
        className="club-context-bar"
        role="status"
        aria-label={`Currently in ${possessive(clubName)} Club Executive Panel`}
      >
        <span className="club-context-bar-badge" aria-hidden="true">
          {logoSrc ? (
            // Logos come from wherever the club uploaded them, so a plain img (no next/image domain list)
            // eslint-disable-next-line @next/next/no-img-element
            <img className="club-context-bar-logo" src={logoSrc} alt="" />
          ) : (
            clubName.trim().charAt(0).toUpperCase()
          )}
        </span>
        <span className="club-context-bar-text" aria-hidden="true">
          <span className="club-context-bar-eyebrow">Club Executive Panel</span>
          <strong className="club-context-bar-name">{clubName}</strong>
        </span>
      </div>
      {/* The bar is fixed, so this keeps the page from starting underneath it */}
      <div className="club-context-bar-spacer" aria-hidden="true" />
    </>
  );
}
