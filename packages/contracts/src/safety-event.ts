// PMP-189: the text safety event contract is defined once in voice-core (the relay compiles it) and
// re-exported here so the app bundles the same source. Keep voice-core/src/safety-event.ts dependency-free.
export * from "../../voice-core/src/safety-event";
