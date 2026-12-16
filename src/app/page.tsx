import { redirect } from 'next/navigation';
import FitApp, { type Mode } from '@/components/FitApp';
import type { DriverEntry } from '@/components/DriverStart';
import HomeIntro from '@/components/HomeIntro';
import JsonLd from '@/components/JsonLd';
import headsDb from '@/lib/heads.json';
import { listShaftFamilies } from '@/lib/shaftCatalog';
import { SITE_URL, SITE_DESCRIPTION } from '@/lib/siteMeta';

const MODES: Mode[] = ['driver', 'bag'];
const ENTRIES: DriverEntry[] = ['report', 'link', 'manual', 'questions'];

export default async function Page(props: { searchParams: Promise<{ mode?: string; entry?: string }> }) {
  const searchParams = await props.searchParams;
  if (searchParams.mode === 'shaft') redirect('/shafts');
  const m = searchParams.mode as Mode | undefined;
  const initialMode: Mode = m && MODES.includes(m) ? m : 'choose';
  const e = searchParams.entry as DriverEntry | undefined;
  const initialEntry = e && ENTRIES.includes(e) ? e : undefined;
  const families = listShaftFamilies();
  const weights = families.reduce((n, f) => n + f.weightClasses.length, 0);
  return (
    <>
      <JsonLd siteUrl={SITE_URL} description={SITE_DESCRIPTION} />
      <FitApp
        initialMode={initialMode}
        initialEntry={initialEntry}
        home={<HomeIntro heads={headsDb.heads.length} weights={weights} lines={families.length} />}
      />
    </>
  );
}
