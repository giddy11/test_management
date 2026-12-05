// src/content/bridge.ts
// Event names shared by the page-world hook and the isolated-world recorder.
// They talk through window events: the two worlds share the DOM, not objects.

export const REPLAY_CONFIG = "__servicedesk4u_replay_config"; // recorder → hook: start/stop, masking
export const REPLAY_HELLO = "__servicedesk4u_replay_hello"; // hook → recorder: send me the config
export const REPLAY_REQUEST = "__servicedesk4u_replay_request"; // recorder → hook: hand over the replay (detail: nonce)
export const REPLAY_RESPONSE = "__servicedesk4u_replay_response"; // hook → recorder: "nonce\nevents\nseconds\njson"

export interface ReplayConfig {
  replay: boolean;
  maskText: boolean;
}
