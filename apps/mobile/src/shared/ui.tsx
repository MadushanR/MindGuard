import { useEffect, useRef, useState, type PropsWithChildren, type Ref, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SvgXml } from "react-native-svg";
import type { Emotion } from "@mindguard/contracts";
import { useAI } from "../features/ai/AIProvider";
import { createThemedStyles, useTheme } from "./theme";
import icons from "./icons.json";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBrowserLayout } from "./responsive";
import { ZenOrbArt } from "./ZenOrbArt";
import {
  BREATH_SCALE,
  breathDuration,
  levelToScale,
  orbMotion,
  smoothLevel,
  speakingFallbackLevel,
} from "./zenOrbMotion";
export type IconName = keyof typeof icons;
export function Icon({
  name,
  color,
  size = 21,
}: {
  name: IconName;
  color?: string;
  size?: number;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <SvgXml xml={icons[name]} width={size} height={size} color={color ?? colors.teal} />
    </View>
  );
}
export function Copy({
  children,
  kind = "body",
  center = false,
}: PropsWithChildren<{
  kind?: "body" | "muted" | "caption" | "eyebrow" | "heading" | "title";
  center?: boolean;
}>) {
  const { styles } = useTheme();
  const { model } = useAI();
  return (
    <Text
      accessibilityRole={
        kind === "title" || kind === "heading" ? "header" : undefined
      }
      style={[
        styles[kind],
        center && { textAlign: "center" },
        model.saved.preferences.largerText && {
          fontSize: styles[kind].fontSize * 1.25,
          lineHeight: styles[kind].lineHeight * 1.25,
        },
      ]}
    >
      {children}
    </Text>
  );
}
export function Button({
  ref,
  label,
  accessibilityLabel,
  onPress,
  kind = "secondary",
  icon,
  disabled = false,
  selected,
}: {
  ref?: Ref<ComponentRef<typeof View>>;
  label: string;
  accessibilityLabel?: string;
  onPress(): void;
  kind?: "primary" | "secondary" | "danger" | "text";
  icon?: IconName;
  disabled?: boolean;
  selected?: boolean;
}) {
  const { colors, mode } = useTheme();
  const local = componentStyles[mode];
  const [focus, setFocus] = useState(false),
    { model } = useAI();
  const foreground =
    kind === "primary"
      ? colors["on-primary"]
      : kind === "danger"
        ? colors["danger-text"]
        : colors.teal;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      onPress={onPress}
      style={({ pressed }) => [
        local.button,
        kind === "primary" && {
          backgroundColor: colors.teal,
          borderColor: colors.teal,
        },
        kind === "danger" && {
          backgroundColor: colors["danger-background"],
          borderColor: colors["danger-border"],
        },
        kind === "text" && {
          backgroundColor: "transparent",
          borderColor: "transparent",
          paddingHorizontal: 0,
        },
        pressed && { opacity: 0.75 },
        disabled && { opacity: 0.5 },
        focus && {
          outlineColor: colors.focus,
          outlineWidth: 2,
          outlineOffset: 3,
        },
      ]}
    >
      {icon ? <Icon name={icon} color={foreground} /> : null}
      <Text
        style={{
          color: foreground,
          fontSize: model.saved.preferences.largerText ? 17 : 13,
          lineHeight: 20,
          fontWeight: "600",
          flexShrink: 1,
          textAlign: "center",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Card({
  children,
  soft = false,
}: PropsWithChildren<{ soft?: boolean }>) {
  const { styles } = useTheme();
  return <View style={[styles.card, soft && styles.soft]}>{children}</View>;
}
export function Intro({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <View style={{ gap: 12, marginBottom: 8 }}>
      <Copy kind="eyebrow">{eyebrow}</Copy>
      <Copy kind="title">{title}</Copy>
      <Copy kind="muted">{description}</Copy>
    </View>
  );
}
/**
 * Message boxes on web: Enter sends and Shift+Enter starts a new line.
 * Phone keyboards keep Return for new lines, as most mobile chat apps do.
 */
export function isSendKey(event: Parameters<NonNullable<TextInputProps["onKeyPress"]>>[0]) {
  if (Platform.OS !== "web") return false;
  const key = event.nativeEvent as { key: string; shiftKey?: boolean; isComposing?: boolean };
  // Leave Shift+Enter and IME composition (e.g. Japanese input) alone.
  if (key.key !== "Enter" || key.shiftKey || key.isComposing) return false;
  event.preventDefault();
  return true;
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { colors, styles } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Copy>{label}</Copy>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.field,
          props.multiline && { minHeight: 110, textAlignVertical: "top" },
          focused && { borderColor: colors.focus, borderWidth: 2 },
          props.style,
        ]}
      />
    </View>
  );
}
export function Toggle({
  label,
  description,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange(value: boolean): void;
  disabled?: boolean;
}) {
  const { colors, mode } = useTheme();
  return (
    <View style={componentStyles[mode].toggle}>
      <View style={{ flex: 1, gap: 4 }}>
        <Copy>{label}</Copy>
        {description ? <Copy kind="caption">{description}</Copy> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: colors["field-border"], true: colors.teal }}
        thumbColor={colors["switch-thumb"]}
      />
    </View>
  );
}
export function Notice({
  children,
  error = false,
}: PropsWithChildren<{ error?: boolean }>) {
  const { colors, mode } = useTheme();
  return (
    <View
      accessibilityLiveRegion={error ? "assertive" : "polite"}
      style={[
        componentStyles[mode].notice,
        error && {
          backgroundColor: colors["error-background"],
          borderColor: colors["error-border"],
        },
      ]}
    >
      <Icon name={error ? "alert" : "leaf"} />
      <View style={{ flex: 1, gap: 8 }}>
        <Copy kind="muted">{children}</Copy>
      </View>
    </View>
  );
}
export function MenuRow({
  label,
  description,
  onPress,
  icon = "arrow",
  selected,
}: {
  label: string;
  description?: string;
  onPress(): void;
  icon?: IconName;
  selected?: boolean;
}) {
  const { colors, mode } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed }) => [
        componentStyles[mode].menu,
        pressed && { backgroundColor: colors.sage },
        focused && { outlineColor: colors.focus, outlineWidth: 2 },
      ]}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Copy>{label}</Copy>
        {description ? <Copy kind="caption">{description}</Copy> : null}
      </View>
      <Icon name={icon} />
    </Pressable>
  );
}
export function Dialog({
  title,
  children,
  onClose,
  visible = true,
}: PropsWithChildren<{ title: string; onClose(): void; visible?: boolean }>) {
  const { mode } = useTheme();
  const local = componentStyles[mode];
  const insets = useSafeAreaInsets();
  const { desktop } = useBrowserLayout();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      accessibilityLabel={title}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={local.mask}
        behavior={
          Platform.OS === "ios"
            ? "padding"
            : Platform.OS === "android"
              ? "height"
              : undefined
        }
        keyboardVerticalOffset={Platform.OS === "web" ? 0 : insets.top}
      >
        <View
          accessibilityViewIsModal
          style={[local.dialog, desktop && { maxWidth: 620 }]}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 25, gap: 16 }}
          >
            <Copy kind="heading">{title}</Copy>
            {children}
            <Button label="Cancel" onPress={onClose} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export function EmotionBadge({
  label,
  status,
}: {
  label: Emotion;
  status: string;
}) {
  const { emotionColors } = useTheme();
  const c = emotionColors[label.toLowerCase() as keyof typeof emotionColors];
  return (
    <View
      style={{
        alignSelf: "flex-start",
        borderRadius: 20,
        backgroundColor: c.labelBackground,
        paddingHorizontal: 12,
        paddingVertical: 6,
      }}
    >
      <Text style={{ color: c.labelText, fontSize: 12, lineHeight: 19 }}>
        {label} · {status}
      </Text>
    </View>
  );
}
/** True when the system or the in-app preference asks for reduced motion (assumed until known). */
export function useReducedMotion() {
  const { model } = useAI();
  const [systemReduced, setSystemReduced] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setSystemReduced(value);
    });
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setSystemReduced,
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return systemReduced || model.saved.preferences.reducedMotion;
}
/**
 * Zen's glass orb. It breathes slowly while idle or listening and, while Zen is
 * speaking, grows with the loudness `outputLevel` reports each frame (or a
 * speech-like pulse when that returns null). Reduced motion keeps it still.
 */
export function ZenOrb({
  state = "ready",
  compact = false,
  fill = false,
  outputLevel,
}: {
  state?: string;
  compact?: boolean;
  /** Fill the parent's box instead of using a fixed size. */
  fill?: boolean;
  outputLevel?: () => number | null;
}) {
  const reduced = useReducedMotion(),
    [breath] = useState(() => new Animated.Value(0)),
    [voice] = useState(() => new Animated.Value(1)),
    [scale] = useState(() =>
      Animated.multiply(
        voice,
        breath.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + BREATH_SCALE] }),
      ),
    ),
    levelSource = useRef(outputLevel);
  useEffect(() => {
    levelSource.current = outputLevel;
  });
  const motion = orbMotion(state, reduced);
  useEffect(() => {
    breath.setValue(0);
    if (motion !== "breathe") return;
    const duration = breathDuration(state);
    const useNativeDriver = Platform.OS !== "web";
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { toValue: 1, duration, useNativeDriver }),
        Animated.timing(breath, { toValue: 0, duration, useNativeDriver }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [motion, state, breath]);
  useEffect(() => {
    voice.setValue(1);
    if (motion !== "speak") return;
    const started = Date.now();
    let level = 0,
      frame = requestAnimationFrame(function follow() {
        const measured = levelSource.current?.() ?? null;
        level = smoothLevel(level, measured ?? speakingFallbackLevel(Date.now() - started));
        voice.setValue(levelToScale(level));
        frame = requestAnimationFrame(follow);
      });
    return () => {
      cancelAnimationFrame(frame);
      voice.setValue(1);
    };
  }, [motion, voice]);
  const size = compact ? 48 : 178;
  return (
    <View
      testID="zen-orb"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={
        fill
          ? { width: "100%", height: "100%" }
          : { height: size + (compact ? 0 : 54), alignItems: "center", justifyContent: "center" }
      }
    >
      <Animated.View
        testID="zen-orb-body"
        style={{
          width: fill ? "100%" : size,
          height: fill ? "100%" : size,
          transform: [{ scale }],
        }}
      >
        <ZenOrbArt size={fill ? "100%" : size} live={motion !== "static"} />
      </Animated.View>
    </View>
  );
}
const componentStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  button: {
    minHeight: 49,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors["button-border"],
    backgroundColor: colors.card,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 10,
  },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    minHeight: 60,
    paddingVertical: 6,
  },
  notice: {
    backgroundColor: colors.sage,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  menu: {
    minHeight: 65,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    gap: 12,
    borderBottomWidth: 1,
    borderColor: colors.line,
  },
  mask: {
    flex: 1,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
    padding: 18,
  },
  dialog: {
    width: "100%",
    maxWidth: 430,
    maxHeight: "90%",
    borderRadius: 28,
    backgroundColor: colors.card,
    overflow: "hidden",
  },
}));
