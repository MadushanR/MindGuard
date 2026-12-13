import { View } from "react-native";
import { ZenOrbArt } from "../../shared/ZenOrbArt";

/** A still orb beside each reply, so a long conversation is not full of motion. */
export function ZenReplyOrb() {
  return (
    <View
      testID="zen-reply-orb"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      aria-hidden
    >
      <ZenOrbArt size={44} />
    </View>
  );
}
