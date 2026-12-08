import { FEATURES } from '@/lib/features';
import { REPO_URL } from '@/lib/siteMeta';

/** The header on every page: the name, then plain links. Driver and bag open
 *  their flows on the home page, so those are full page loads. */
export function SiteHeader() {
  const source = FEATURES.publicRepo ? REPO_URL : '/method#open';
  const data = FEATURES.publicRepo ? `${REPO_URL}/tree/main/src/lib` : '/method#open';
  return (
    <header className="fit-header">
      <a className="fit-wordmark" href="/">fit.golf</a>
      <nav className="fit-nav" aria-label="Main">
        <a href="/?mode=driver">Driver + shaft</a>
        <a href="/shafts">Shaft</a>
        <a href="/?mode=bag">Top of bag</a>
        <a href="/method">Method</a>
        <a href={source}>Source code</a>
        <a href={data}>Data</a>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="fit-footer">
      <span>GolferX, Inc.</span>
      <span>·</span>
      <span>Code AGPL-3.0, equipment data CC BY-SA 4.0</span>
      <span>·</span>
      <a href="/about">About</a>
      <span>·</span>
      <a href="/privacy">Privacy</a>
      <span>·</span>
      <a href="/terms">Terms</a>
      {FEATURES.feedback && (
        <>
          <span>·</span>
          <a href="/feedback">Suggest a feature</a>
        </>
      )}
    </footer>
  );
}
