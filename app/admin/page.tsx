import Link from "next/link";
import { getRepo } from "@/lib/repo-server";
import { seedDb } from "@/data/seed";
import { isBot, listVisits, visitTotals } from "@/lib/visits";

// Admin: who visits and what they type. Gated by middleware (ADMIN_KEY cookie). Times in KST.
export const dynamic = "force-dynamic";

const KST = 9 * 3600_000;
const day = (iso: string) => new Date(Date.parse(iso) + KST).toISOString().slice(0, 10);
const time = (iso: string) => new Date(Date.parse(iso) + KST).toISOString().slice(5, 16).replace("T", " ");
const short = (id?: string) => (id ? id.slice(0, 6) : "—");

function browser(ua = "") {
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "";
  const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "";
  return [b, os].filter(Boolean).join(" · ") || ua.slice(0, 30);
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ device?: string }> }) {
  const { device } = await searchParams;
  const [db, allVisits, totals] = await Promise.all([getRepo().dev.dump(), listVisits(), visitTotals()]);
  const jobs = db.jobs;
  const visits = allVisits.filter((v) => !isBot(v));
  const today = day(new Date().toISOString());

  const prompts = jobs
    .filter((j) => j.kind === "generate" || j.kind === "signature-extract")
    .map((j) => ({ ...j, input: (j.input ?? {}) as { prompt?: string; device?: string } }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shownPrompts = (device ? prompts.filter((p) => p.input.device === device) : prompts).slice(0, 300);
  const shownVisits = (device ? visits.filter((v) => v.device === device) : visits).slice(0, 300);

  const todayVisits = visits.filter((v) => day(v.t) === today);
  const days = Array.from({ length: 7 }, (_, i) => day(new Date(Date.now() - i * 86400_000).toISOString()));
  const perDay = days.map((d) => {
    const v = visits.filter((x) => day(x.t) === d);
    return { d, views: v.length, people: new Set(v.map((x) => x.device)).size, gens: prompts.filter((p) => day(p.createdAt) === d).length };
  });

  // All time, seed (demo) content excluded.
  const seed = seedDb();
  const userMade = <T extends { id: string }>(all: T[], seeded: T[]) => {
    const ids = new Set(seeded.map((x) => x.id));
    return all.filter((x) => !ids.has(x.id)).length;
  };
  const gens = jobs.filter((j) => j.kind === "generate");
  const gensDone = gens.filter((j) => j.status === "done");
  const ms = gensDone.map((j) => (j.result as { ms?: number } | undefined)?.ms).filter((n): n is number => typeof n === "number").sort((a, b) => a - b);
  const genDevices = new Map<string, number>();
  for (const j of gens) {
    const d = (j.input as { device?: string } | undefined)?.device;
    if (d) genDevices.set(d, (genDevices.get(d) ?? 0) + 1);
  }
  const allTime: [string, string | number][] = [
    ["Page views", totals.views],
    ["Unique visitors", totals.devices],
    ["Views per visitor", totals.devices ? (totals.views / totals.devices).toFixed(1) : "—"],
    ["Countries", new Set(visits.map((v) => v.country).filter(Boolean)).size],
    ["AI generations", gens.length],
    ["Generation success", gens.length ? `${Math.round((gensDone.length / gens.length) * 100)}%` : "—"],
    ["Median generation", ms.length ? `${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)}s` : "—"],
    ["People who generated", genDevices.size],
    ["Projects created", userMade(db.projects, seed.projects)],
    ["Motions made", userMade(db.expressions, seed.expressions)],
    ["Saved to library", userMade(db.library, seed.library)],
    ["Share links", userMade(db.shares, seed.shares)],
  ];

  // Funnel by device over the kept visits (latest 5,000) + generation jobs.
  const reached = (test: (path: string) => boolean) => new Set(visits.filter((v) => test(v.path)).map((v) => v.device));
  const landed = reached(() => true);
  const funnel: [string, number][] = [
    ["Visited", landed.size],
    ["Opened the Lab", reached((p) => p.startsWith("/lab")).size],
    ["Opened a project", reached((p) => p.startsWith("/lab/p/")).size],
    ["Generated a motion", [...genDevices.keys()].filter((d) => landed.has(d)).length],
    ["Generated 2+ times", [...genDevices].filter(([d, n]) => landed.has(d) && n >= 2).length],
  ];

  const deviceLink = (id?: string) =>
    id ? (
      <Link href={`/admin?device=${id}`} className="font-mono text-neutral-500 underline-offset-2 hover:underline">
        {short(id)}
      </Link>
    ) : (
      <span className="text-neutral-300">—</span>
    );

  return (
    <main className="mx-auto max-w-[1280px] px-8 py-10 text-[14px]">
      <h1 className="text-[24px] font-semibold">PURE admin</h1>
      <p className="mt-1 text-neutral-500">
        Times in KST. Visits are kept for the latest 5,000 page views. A device is one browser (cookie).
        {device && (
          <>
            {" "}Filtered to device <span className="font-mono">{short(device)}</span> ·{" "}
            <Link href="/admin" className="underline">show all</Link>
          </>
        )}
      </p>

      <section className="mt-6">
        <h2 className="mb-2 text-[16px] font-semibold">All time</h2>
        <div className="grid grid-cols-4 gap-3">
          {allTime.map(([label, n]) => (
            <div key={label} className="rounded-xl border border-neutral-200 p-4">
              <div className="text-neutral-500">{label}</div>
              <div className="mt-1 text-[28px] font-semibold tabular-nums">{n}</div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-neutral-500">Bots and deploy checks excluded. Projects, motions, library and shares exclude the demo seed.</p>
      </section>

      <section className="mt-8">
        <h2 className="mb-2 text-[16px] font-semibold">Funnel (unique visitors)</h2>
        <table className="w-full max-w-[560px] tabular-nums">
          <thead className="text-left text-neutral-500">
            <tr><th className="py-1 font-normal">Step</th><th className="font-normal">People</th><th className="font-normal">of visitors</th><th className="font-normal">from previous</th></tr>
          </thead>
          <tbody>
            {funnel.map(([label, n], i) => (
              <tr key={label} className="border-t border-neutral-100">
                <td className="py-1">{label}</td>
                <td>{n}</td>
                <td className="text-neutral-500">{funnel[0][1] ? `${Math.round((n / funnel[0][1]) * 100)}%` : "—"}</td>
                <td className="text-neutral-500">{i && funnel[i - 1][1] ? `${Math.round((n / funnel[i - 1][1]) * 100)}%` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <h2 className="mt-8 text-[16px] font-semibold">Today</h2>
      <section className="mt-2 grid grid-cols-3 gap-3">
        {[
          ["Page views today", todayVisits.length],
          ["Visitors today", new Set(todayVisits.map((v) => v.device)).size],
          ["AI calls today", prompts.filter((p) => day(p.createdAt) === today).length],
        ].map(([label, n]) => (
          <div key={label} className="rounded-xl border border-neutral-200 p-4">
            <div className="text-neutral-500">{label}</div>
            <div className="mt-1 text-[28px] font-semibold tabular-nums">{n}</div>
          </div>
        ))}
      </section>

      <section className="mt-6">
        <h2 className="mb-2 text-[16px] font-semibold">Last 7 days</h2>
        <table className="w-full max-w-[560px] tabular-nums">
          <thead className="text-left text-neutral-500">
            <tr><th className="py-1 font-normal">Day</th><th className="font-normal">Page views</th><th className="font-normal">Visitors</th><th className="font-normal">AI calls</th></tr>
          </thead>
          <tbody>
            {perDay.map((r) => (
              <tr key={r.d} className="border-t border-neutral-100"><td className="py-1">{r.d}</td><td>{r.views}</td><td>{r.people}</td><td>{r.gens}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mt-8">
        <h2 className="mb-2 text-[16px] font-semibold">Prompts ({shownPrompts.length})</h2>
        <table className="w-full">
          <thead className="text-left text-neutral-500">
            <tr><th className="w-[110px] py-1 font-normal">Time</th><th className="w-[80px] font-normal">Device</th><th className="w-[110px] font-normal">Kind</th><th className="font-normal">Prompt</th><th className="w-[70px] font-normal">Status</th><th className="w-[60px] font-normal">ms</th></tr>
          </thead>
          <tbody>
            {shownPrompts.map((j) => (
              <tr key={j.id} className="border-t border-neutral-100 align-top">
                <td className="py-1 tabular-nums">{time(j.createdAt)}</td>
                <td>{deviceLink(j.input.device)}</td>
                <td className="text-neutral-500">{j.kind}</td>
                <td>
                  {j.projectId ? <Link href={`/lab/p/${j.projectId}`} className="hover:underline">{j.input.prompt ?? "—"}</Link> : (j.input.prompt ?? "—")}
                </td>
                <td className="text-neutral-500">{j.status}</td>
                <td className="tabular-nums text-neutral-500">{(j.result as { ms?: number } | undefined)?.ms ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mt-8">
        <h2 className="mb-2 text-[16px] font-semibold">Visits ({shownVisits.length})</h2>
        <table className="w-full">
          <thead className="text-left text-neutral-500">
            <tr><th className="w-[110px] py-1 font-normal">Time</th><th className="w-[80px] font-normal">Device</th><th className="font-normal">Page</th><th className="font-normal">From</th><th className="font-normal">Where</th><th className="font-normal">Browser</th></tr>
          </thead>
          <tbody>
            {shownVisits.map((v, i) => (
              <tr key={i} className="border-t border-neutral-100 align-top">
                <td className="py-1 tabular-nums">{time(v.t)}</td>
                <td>{deviceLink(v.device)}</td>
                <td className="break-all">{v.path}</td>
                <td className="break-all text-neutral-500">{v.ref ?? ""}</td>
                <td className="text-neutral-500">{[v.city, v.country].filter(Boolean).join(", ")}</td>
                <td className="text-neutral-500">{browser(v.ua)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
