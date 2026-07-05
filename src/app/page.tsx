import Link from "next/link";
import { getMonitorData } from "@/lib/applications/analytics";
import { sweepGhosted } from "@/lib/applications/ghost-sweep";
import { MonitorBoard } from "@/components/board/MonitorBoard";

export const dynamic = "force-dynamic";

export default async function Board() {
  // Lazy ghost sweep: board load is this local app's "cron tick".
  await sweepGhosted();
  const data = await getMonitorData();

  if (data.apps.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <h1 className="text-2xl font-semibold">Application pipeline</h1>
        <p className="mt-3 text-muted">
          No applications yet. Tailor your first resume to get started.
        </p>
        <Link
          href="/tailor"
          className="mt-6 inline-block rounded bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-hover"
        >
          Tailor a Resume
        </Link>
      </div>
    );
  }

  return <MonitorBoard data={data} />;
}
