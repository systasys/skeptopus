import React, { useEffect, useState } from "react";
import ForgeReconciler, { Stack, Heading, Text, DynamicTable, Lozenge, Spinner, StackBarChart } from "@forge/react";
import { invoke } from "@forge/bridge";

const pct = (a, b) => (b ? Math.round((100 * a) / b) + " %" : "n/a");

function App() {
  const [data, setData] = useState(null);
  useEffect(() => { invoke("board").then(setData); }, []);
  if (!data) return <Spinner />;
  const authors = [...data.authors].sort((a, b) => b.claims - a.claims);
  const chart = authors.flatMap((a) => [
    ["SEEN", a.SEEN], ["CONTRADICTED", a.CONTRADICTED], ["NOT FOUND", a.NOT_FOUND], ["COULDN'T LOOK", a.COULD_NOT_LOOK],
  ].map(([verdict, n]) => ({ who: a.name, verdict, n: n ?? 0 })));
  const head = { cells: ["Who claimed", "Kind", "Claims", "Seen", "Contradicted", "Not found", "Couldn't look", "Contradiction rate", "Unwitnessed share"].map((c, i) => ({ key: String(i), content: c })) };
  const rows = authors.map((a) => ({
    key: a.id,
    cells: [
      a.name, <Lozenge appearance={a.kind === "app" ? "new" : "default"}>{a.kind === "app" ? "AGENT" : "PERSON"}</Lozenge>,
      a.claims, a.SEEN, a.CONTRADICTED, a.NOT_FOUND, a.COULD_NOT_LOOK,
      pct(a.CONTRADICTED, a.claims), pct(a.COULD_NOT_LOOK, a.claims),
    ].map((content, i) => ({ key: String(i), content })),
  }));
  return (
    <Stack space="space.200">
      <Heading as="h3">How often "done" holds, per author</Heading>
      <Text>Every number below comes from a sealed receipt. A claim the witness could not check is counted as unwitnessed, never as done.</Text>
      {chart.length ? <StackBarChart data={chart} xAccessor="who" yAccessor="n" colorAccessor="verdict" title="Claims by verdict" colorPalette={[{ key: "SEEN", value: "#22A06B" }, { key: "CONTRADICTED", value: "#C9372C" }, { key: "NOT FOUND", value: "#E2B203" }, { key: "COULDN'T LOOK", value: "#8590A2" }]} /> : null}
      <DynamicTable head={head} rows={rows} emptyView="No claim witnessed yet. Every comment that says work is done, and every move to Done, adds a sealed receipt to this count." />
    </Stack>
  );
}
ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
