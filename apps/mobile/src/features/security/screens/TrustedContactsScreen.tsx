import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import copy from "../../../../../../packages/fixtures/security/trusted-contacts.json";
import { Page } from "../../../shared/Page";
import { Button, Card, Copy, Dialog, Icon, Intro, Notice } from "../../../shared/ui";
import { route } from "../../../shared/navigation";
import { ResponsiveGrid } from "../../../shared/responsive";
import { createThemedStyles, useTheme } from "../../../shared/theme";
import { useRecipients } from "../RecipientsProvider";
import { recipientRelationshipLabel, type TrustedRecipient } from "../recipients";
import { useSecuritySessionOptional } from "../SecuritySessionProvider";
import { ContactEmailActions } from "./ContactEmailActions";

export function TrustedContactsScreen() {
  const account = useSecuritySessionOptional();
  const { mode } = useTheme();
  const local = screenStyles[mode];
  const { recipients, ready, readError, writeError, saving, restoreRecipients, removeRecipient } =
    useRecipients();
  const [selected, setSelected] = useState<TrustedRecipient | null>(null);
  const [deleting, setDeleting] = useState(false);
  const pending = useRef(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const closeDelete = () => { if (!pending.current) { setSelected(null); setDeleteError(null); } };
  return (
    <Page wide>
      <Intro {...copy} />
      {account ? <Notice>{account.identity ? "Save the people you trust and email them directly from MindGuard. They do not need a MindGuard account. Review each message before sending." : "Sign in to open your account's contacts. Existing synthetic device contacts stay separate."}</Notice> : null}
      {account && !account.identity ? <Button label="Sign in" onPress={() => router.push(route(3))} /> : null}
      <Button
        label="Add trusted contact"
        kind="primary"
        icon="user"
        disabled={!!account && !account.identity}
        onPress={() => router.push({
          pathname: route(20) as "/add-recipient",
          params: { origin: "trusted-contacts" },
        })}
      />
      {readError ? (
        <Card>
          <Notice error>{copy.readError}</Notice>
          <Button
            label="Retry opening contacts"
            onPress={() => void restoreRecipients()}
          />
        </Card>
      ) : !ready ? (
        <Notice>{copy.loading}</Notice>
      ) : recipients.length ? (
        <ResponsiveGrid>
          {recipients.map((recipient) => (
            <Card key={recipient.id}>
              <View style={local.person}>
                <Icon name="user" size={26} />
              </View>
              <Copy kind="heading">{recipient.name}</Copy>
              <Copy kind="muted">
                {recipientRelationshipLabel(recipient.relationship)}
              </Copy>
              <ContactEmailActions contact={recipient} account={account} />
              <Button label="Delete contact" accessibilityLabel={`Delete contact ${recipient.name}`} kind="danger"
                disabled={saving || deleting || (!!account && !account.identity)}
                onPress={() => { setSelected(recipient); setDeleteError(null); setNotice(null); }} />
            </Card>
          ))}
        </ResponsiveGrid>
      ) : (
        <Card>
          <View style={local.empty}>
            <View style={local.person}>
              <Icon name="user" size={32} />
            </View>
            <Copy kind="heading" center>
              {copy.emptyTitle}
            </Copy>
            <Copy kind="muted" center>
              {copy.emptyDescription}
            </Copy>
          </View>
        </Card>
      )}
      {saving ? <Notice>{copy.saving}</Notice> : null}
      {writeError ? <Notice error>{copy.writeError}</Notice> : null}
      {notice ? <Notice>{notice}</Notice> : null}
      {selected ? <Dialog title="Delete trusted contact?" onClose={closeDelete}>
        <Copy>Delete {selected.name}{selected.email ? ` (${selected.email})` : ""} from your trusted contacts?</Copy>
        <Copy>This removes their saved contact details. Previously sent emails cannot be recalled. Sharing access and in-app alert permissions are managed separately.</Copy>
        {deleteError ? <Notice error>{deleteError}</Notice> : null}
        <Button label="Confirm delete" kind="danger" disabled={deleting} onPress={() => {
          if (pending.current) return;
          pending.current = true; setDeleting(true); setDeleteError(null);
          void removeRecipient(selected.id).then(() => {
            setSelected(null); setNotice("Trusted contact deleted.");
          }).catch(() => setDeleteError("Could not confirm deletion. Refresh contacts to check, or retry deleting this contact safely."))
            .finally(() => { pending.current = false; setDeleting(false); });
        }} />
      </Dialog> : null}
      <Button
        label="Manage sharing permissions"
        kind="text"
        onPress={() => router.push(route(14))}
      />
    </Page>
  );
}
const screenStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  empty: { alignItems: "center", gap: 16, paddingVertical: 16 },
  person: {
    alignSelf: "center",
    padding: 18,
    borderRadius: 50,
    backgroundColor: colors.sage,
    alignItems: "center",
    justifyContent: "center",
  },
}));
