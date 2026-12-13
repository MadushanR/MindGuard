import { useEffect, useId, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";
import { useTheme } from "./theme";

// Rings wrapped around the lower half of the sphere, in a 200×200 view box.
const bands = [
  { d: "M-6 160 Q92 150 206 84", width: 3.4 },
  { d: "M0 186 Q104 170 206 118", width: 2.8 },
  { d: "M28 208 Q122 186 200 168", width: 2.2 },
];
/** Milliseconds for the rings to sweep one way; they ease back and forth. */
export const ORB_FLOW_MS = 6500;
const fill = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;

/**
 * Zen's glass orb. Purely decorative: callers hide it from assistive technology.
 * With `live`, the rings drift around the sphere and the highlight shimmers;
 * callers turn it off for reduced motion.
 */
export function ZenOrbArt({ size, live = false }: { size: number | `${number}%`; live?: boolean }) {
  const { colors } = useTheme();
  // Gradient ids are document-global on web, so each orb needs its own.
  const id = `zen${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [flow] = useState(() => new Animated.Value(0));
  useEffect(() => {
    flow.setValue(0);
    if (!live) return;
    const useNativeDriver = Platform.OS !== "web";
    const easing = Easing.inOut(Easing.sin);
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(flow, { toValue: 1, duration: ORB_FLOW_MS, easing, useNativeDriver }),
        Animated.timing(flow, { toValue: 0, duration: ORB_FLOW_MS, easing, useNativeDriver }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [live, flow]);
  const rotate = flow.interpolate({ inputRange: [0, 1], outputRange: ["-7deg", "9deg"] });
  const shimmer = flow.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.78, 1, 0.78] });
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 9999,
        overflow: "hidden",
      }}
    >
      <Svg style={fill} width="100%" height="100%" viewBox="0 0 200 200">
        <Defs>
          <RadialGradient id={`${id}body`} cx="56%" cy="64%" r="60%" fx="54%" fy="70%">
            <Stop offset="0" stopColor={colors["orb-deep"]} />
            <Stop offset="0.55" stopColor={colors["orb-mid"]} />
            <Stop offset="0.88" stopColor={colors["orb-edge"]} />
            <Stop offset="1" stopColor={colors["orb-rim"]} />
          </RadialGradient>
        </Defs>
        <Circle cx="100" cy="100" r="100" fill={colors["orb-edge"]} opacity={0.28} />
        <Circle cx="100" cy="100" r="96" fill={`url(#${id}body)`} />
      </Svg>
      {/* The ring layer is larger than the orb so it never shows an edge while it turns. */}
      <Animated.View
        testID="zen-orb-bands"
        style={{ position: "absolute", top: "-20%", left: "-20%", width: "140%", height: "140%", transform: [{ rotate }] }}
      >
        <Svg width="100%" height="100%" viewBox="-40 -40 280 280">
          <Defs>
            <LinearGradient id={`${id}band`} x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={colors["orb-band"]} stopOpacity={0.55} />
              <Stop offset="0.45" stopColor={colors["orb-band"]} stopOpacity={0.95} />
              <Stop offset="1" stopColor={colors["orb-band"]} stopOpacity={0.7} />
            </LinearGradient>
          </Defs>
          {bands.map((band) => (
            <G key={band.d}>
              <Path d={band.d} fill="none" stroke={colors["orb-band"]} strokeOpacity={0.18} strokeWidth={band.width * 3.2} strokeLinecap="round" />
              <Path d={band.d} fill="none" stroke={`url(#${id}band)`} strokeWidth={band.width} strokeLinecap="round" />
            </G>
          ))}
        </Svg>
      </Animated.View>
      <Animated.View style={[fill, { opacity: shimmer }]}>
        <Svg width="100%" height="100%" viewBox="0 0 200 200">
          <Defs>
            <RadialGradient id={`${id}shine`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor="#ffffff" stopOpacity={0.95} />
              <Stop offset="0.45" stopColor="#ffffff" stopOpacity={0.4} />
              <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Ellipse cx="68" cy="54" rx="46" ry="34" fill={`url(#${id}shine)`} transform="rotate(-32 68 54)" />
        </Svg>
      </Animated.View>
      <Svg style={fill} width="100%" height="100%" viewBox="0 0 200 200">
        <Circle cx="100" cy="100" r="96" fill="none" stroke={colors["orb-rim"]} strokeOpacity={0.9} strokeWidth={2.2} />
      </Svg>
    </View>
  );
}
