import React, { useEffect, useState } from "react";
import ForgeReconciler, { Stack, Inline, Text, Strong, Lozenge, Button, SectionMessage, Spinner, Box, xcss } from "@forge/react";
import { invoke } from "@forge/bridge";

const LOOK = { SEEN: "success", CONTRADICTED: "removed", NOT_FOUND: "moved", COULD_NOT_LOOK: "default" };
const WORD = { SEEN: "SEEN", CONTRADICTED: "CONTRADICTED", NOT_FOUND: "NOT FOUND", COULD_NOT_LOOK: "COULDN'T LOOK" };
const card = xcss({ padding: "space.100", borderColor: "color.border", borderWidth: "border.width", borderStyle: "solid", borderRadius: "border.radius" });

function Receipt({ r }) {
  const who = r.author?.name ? ` · ${r.author.name}` : "";
  return (
    <Box xcss={card}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={LOOK[r.overall]} isBold>{WORD[r.overall]}</Lozenge>
          <Text size="small">#{r.seq} · {r.source?.kind}{who} · {String(r.at).slice(0, 16).replace("T", " ")} UTC</Text>
        </Inline>
        {r.rows.map((x, i) => (
          <Stack key={i} space="space.025">
            <Lozenge appearance={LOOK[x.verdict]} maxWidth="100%">{WORD[x.verdict]}</Lozenge>
            <Text><Strong>{x.claim}</Strong>. {x.why}</Text>
          </Stack>
        ))}
        <Text size="small">seal {r.hash.slice(0, 16)} ← {r.prev === "GENESIS" ? "first receipt" : r.prev.slice(0, 16)}</Text>
      </Stack>
    </Box>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { invoke("issueReceipts").then(setData); }, []);
  if (!data) return <Spinner />;
  const rs = [...data.receipts].reverse();
  const contradicted = data.receipts.filter((r) => r.overall === "CONTRADICTED").length;
  return (
    <Stack space="space.150">
      {data.chain.ok
        ? <SectionMessage appearance={contradicted ? "warning" : "information"} title={`${data.receipts.length} receipt${data.receipts.length === 1 ? "" : "s"}, chain intact`}>
            <Text>{contradicted ? `${contradicted} check${contradicted === 1 ? "" : "s"} found a claim that Bitbucket or Jira contradicts.` : "Every claim here was read from Bitbucket or Jira, not taken from the agent."}</Text>
          </SectionMessage>
        : <SectionMessage appearance="error" title={`Receipt chain broken at #${data.chain.at}`}><Text>{data.chain.why}</Text></SectionMessage>}
      <Button appearance="primary" isDisabled={busy} onClick={async () => { setBusy(true); setData(await invoke("witnessNow")); setBusy(false); }}>
        {busy ? "Witnessing…" : "Witness this issue now"}
      </Button>
      {rs.length ? rs.map((r) => <Receipt key={r.hash} r={r} />) : <SectionMessage appearance="information" title="No claim witnessed yet">
            <Text>Link a Bitbucket pull request in this issue, then comment the way an agent would, for example "Done. PR 462 merged, CI green, deployed to prod." The witness answers under the comment within seconds, and its receipt appears here. Moving the issue to Done checks the linked pull requests again.</Text>
          </SectionMessage>}
    </Stack>
  );
}
ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
