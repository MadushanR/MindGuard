import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { route } from "./navigation";
import { useTheme } from "./theme";
import { Icon } from "./ui";

const tabs = [[5,"Home","home"],[6,"Talk","chat"],[9,"Trends","trend"],[21,"For You","spark"]] as const;
const desktopTabs = [...tabs, [12, "Trusted Contacts", "user"]] as const;
export function PrimaryNavigation({ path, desktop = false }: { path: string; desktop?: boolean }) {
  const { colors } = useTheme();
  return <View role="navigation" accessibilityLabel="Main navigation" testID={desktop ? "desktop-navigation" : "mobile-navigation"}
    style={{ flexDirection: "row", justifyContent: "space-around", backgroundColor: colors.card,
      borderTopWidth: desktop ? 0 : 1, borderColor: colors.line, paddingVertical: desktop ? 0 : 4 }}>
    {(desktop ? desktopTabs : tabs).map(([id,label,icon]) => {
      const selected = path === route(id) || (id === 6 && path === "/voice");
      return <Pressable key={id} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
        onPress={() => router.navigate(route(id))}
        style={{ flexDirection: desktop ? "row" : "column", alignItems: "center", justifyContent: "center",
          // Desktop tabs fill the header so the selected underline meets its border.
          minHeight: desktop ? 64 : 48, paddingHorizontal: desktop ? 13 : 10, gap: 4, borderRadius: desktop ? 0 : 16,
          borderBottomWidth: desktop && selected ? 3 : 0, borderColor: colors.teal,
          backgroundColor: !desktop && selected ? colors.sage : colors.card }}>
        <Icon name={icon} /><Text style={{ color: colors.ink, fontWeight: selected ? "700" : "500", fontSize: desktop ? 15 : 12 }}>{label}</Text>
      </Pressable>;
    })}
  </View>;
}
