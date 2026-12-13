// Fixed bar at the top of the club panel naming the current club.

import "../css/club-context-bar.css";

type ClubContextBarProps = {
  clubName: string;
  /** The club's logo URL; no logo shows the name alone. */
  logoSrc?: string | null;
};

/** "Nat Hon Soc" -> "Nat Hon Soc's", "Mathletes" -> "Mathletes'" */
const possessive = (name: string) =>
  /s$/i.test(name) ? `${name}\u2019` : `${name}\u2019s`;

/** Band across the top of the Club Executive Panel naming the club being managed. */
export default function ClubContextBar({
  clubName,
  logoSrc,
}: ClubContextBarProps) {
  return (
    <>
      <div className="club-context-bar" role="status">
        {logoSrc && (
          // Logos come from wherever the club uploaded them, so a plain img (no next/image domain list)
          // eslint-disable-next-line @next/next/no-img-element
          <img className="club-context-bar-logo" src={logoSrc} alt="" />
        )}
        <span className="club-context-bar-text">
          Currently in <strong>{possessive(clubName)}</strong> Club Executive
          Panel
        </span>
      </div>
      {/* The bar is fixed, so this keeps the page from starting underneath it */}
      <div className="club-context-bar-spacer" aria-hidden="true" />
    </>
  );
}
