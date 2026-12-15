import { useState } from "react";
import * as Linking from "expo-linking";
import { wellnessResources } from "@mindguard/fixtures";
import { Button, Card, Copy, Dialog, Notice } from "../../shared/ui";

/**
 * The reviewed Canadian support list from packages/fixtures/wellness/resources.json. Shared by the Resources
 * screen and the PMP-101 fixed-resource response in chat, so all of them show the same reviewed content and
 * nothing generated. Phone and messaging links ask for confirmation before leaving the app.
 */
export function ReviewedResources({ compact = false }: { compact?: boolean }) {
  const [pending, setPending] = useState<{ label: string; url: string } | null>(null);
  const [linkError, setLinkError] = useState("");
  const open = async (url: string) => {
    setLinkError("");
    try { await Linking.openURL(url); }
    catch { setLinkError("This device could not open that link. Use the contact details shown here on a phone, or try the website when internet access is available."); }
  };
  return (
    <>
      {compact ? null : <Copy kind="caption">Region: {wellnessResources.region} · Sources checked {wellnessResources.reviewedOn}</Copy>}
      {wellnessResources.items.map((resource) => <Card key={resource.id} soft={resource.id === "crisis"}>
        <Copy kind="heading">{resource.title}</Copy>
        <Copy>{resource.description}</Copy>
        {resource.actions.map((action) => <Button key={action.url} label={action.label} onPress={() => {
          if (/^(tel|sms):/.test(action.url)) { setLinkError(""); setPending(action); }
          else void open(action.url);
        }} />)}
      </Card>)}
      <Notice>{wellnessResources.offline}</Notice>
      {linkError ? <Notice error>{linkError}</Notice> : null}
      {pending ? <Dialog title="Open another app?" onClose={() => setPending(null)}>
        <Copy>{pending.label} opens your phone or messaging app. MindGuard does not place a call, send a message, or attach your records automatically.</Copy>
        <Button label="Continue to phone or messaging app" kind="primary" onPress={() => { const url = pending.url; setPending(null); void open(url); }} />
      </Dialog> : null}
    </>
  );
}
