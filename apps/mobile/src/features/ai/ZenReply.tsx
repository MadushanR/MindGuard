import type { PropsWithChildren } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../../shared/theme";
import { Copy } from "../../shared/ui";
import { ZenReplyOrb } from "./ZenReplyOrb";

export function ZenReply({ children }: PropsWithChildren) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "flex-start" }}>
      <ZenReplyOrb />
      <View style={{ marginLeft: 48, maxWidth: "84%", marginTop: 3 }}>
        <View aria-hidden style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <Svg width={29} height={20}>
            <Path
              d="M1 20 Q1 11 0.7 4 Q0.5 1 3 3 L24 17 Q27 19.5 29 19.5"
              stroke={colors.teal}
              fill="none"
            />
          </Svg>
          <View style={{ flex: 1, borderTopWidth: 1, borderColor: colors.teal }} />
        </View>
        <View style={{
          borderWidth: 1,
          borderTopWidth: 0,
          borderColor: colors.teal,
          borderBottomLeftRadius: 14,
          borderBottomRightRadius: 14,
          paddingHorizontal: 15,
          paddingVertical: 11,
        }}>
          <Copy>{children}</Copy>
        </View>
      </View>
    </View>
  );
}
