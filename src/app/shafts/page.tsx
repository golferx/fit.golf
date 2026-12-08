import type { Metadata } from 'next';
import ShaftTool from '@/components/ShaftTool';

export const metadata: Metadata = {
  title: 'Driver shaft fitting',
  description:
    'Driver shaft fitting from your speed, tempo and spin: weight, flex, torque and bend profile, with the rules each pick met.',
};

/**
 * Standalone /shafts route — thin wrapper around the shared <ShaftTool>
 * component (also mounted as the "shaft" mode on the homepage). ShaftTool
 * renders the page's <main> itself, because its width changes from the
 * intake to the shaft fit. No onBack here: the standalone route has nothing
 * to go back to.
 */
export default function ShaftsPage() {
  return <ShaftTool />;
}
