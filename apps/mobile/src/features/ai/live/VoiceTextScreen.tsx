import { useState } from "react";
import { router } from "expo-router";
import { View } from "react-native";
import { Page } from "../../../shared/Page";
import { Button, Card, Copy, Field, Notice, isSendKey } from "../../../shared/ui";
import { route } from "../../../shared/navigation";
import { ZenReply } from "../ZenReply";
import { ReviewedResources } from "../../wellness/ReviewedResources";
import { useLiveVoice } from "./LiveVoiceProvider";
import { voiceErrorCopy } from "./copy";

export function VoiceTextScreen() {
  const voice = useLiveVoice();
  const [draft, setDraft] = useState("");
  const send = () => {
    const text = draft;
    if (voice.busy || !text.trim()) return;
    void voice.sendText(text).then((sent) => { if (sent) setDraft(""); });
  };
  return (
    <Page>
      <Copy kind="eyebrow">Continue with Zen</Copy>
      <Copy kind="title">A little space for your words.</Copy>
      <Notice>This text handoff is temporary. Only the last few completed turns are kept in memory. Nothing here is saved to history.</Notice>
      <Button label="Conversation history" kind="text" onPress={() => router.push(route(22))} />
      {voice.handoff?.messages.map((message, index) => message.role === "assistant" ? (
        <ZenReply key={`${index}-${message.role}`}>{message.content}</ZenReply>
      ) : (
        <Card key={`${index}-${message.role}`}>
          <Copy kind="caption">You</Copy>
          <Copy>{message.content}</Copy>
        </Card>
      ))}
      {voice.busy ? <View accessibilityLiveRegion="polite"><Copy>Zen is thinking…</Copy></View> : null}
      {voice.update.resourceRoute ? (
        <>
          <Notice>Zen paused this conversation. Support options are below.</Notice>
          <ReviewedResources compact />
          <Button label="Open Resources" icon="book" onPress={() => router.push(route(11))} />
        </>
      ) : voice.error ? <Notice error>{voiceErrorCopy(voice.error)}</Notice> : null}
      {voice.handoff ? (
        <>
          <Field label="Message to Zen" value={draft} onChangeText={setDraft} multiline maxLength={8000} editable={!voice.busy} onKeyPress={(event) => { if (isSendKey(event)) send(); }} />
          <Button label="Send to Zen" kind="primary" disabled={voice.busy || !draft.trim()} onPress={send} />
        </>
      ) : voice.error ? (
        <Button label="Start a text chat" icon="chat" kind="primary" onPress={() => { voice.clearHandoff(); router.replace(route(6)); }} />
      ) : <View accessibilityLiveRegion="polite"><Copy>Moving your conversation to text…</Copy></View>}
      <Button label="Return to voice" icon="mic" onPress={() => { voice.clearHandoff(); router.replace(route(7)); }} />
      <Button label="End temporary conversation" kind="text" onPress={() => { voice.clearHandoff(); router.replace(route(5)); }} />
    </Page>
  );
}
