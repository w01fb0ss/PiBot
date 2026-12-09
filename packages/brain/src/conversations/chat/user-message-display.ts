import type {
  MessageDispatch,
  MessageForward,
  MessageQuote,
  RunOriginRecord,
} from "@pibot/protocol-base";

/**
 * C7: what a trusted routine confirmation tells the display about the message it queues. The text
 * the model receives stays fixed; only the chat presentation is replaced by a system line.
 */
// A type alias (not an interface) keeps the value assignable to the message `usage` JSON record.
export type RoutineNotice = {
  kind: "created" | "updated";
  name?: string;
  /** ISO time of the next scheduled run; absent for folder-driven routines. */
  at?: string;
};

/**
 * FORWARD-DISPLAY: display hints a brain-internal sender attaches to the user message it creates.
 * Never accepted from an RPC: the renderer cannot choose what its own bubble hides.
 */
export interface UserMessageDisplay {
  /** "channel": typed in a messaging app; never treated as someone at this computer. */
  inputOrigin?: "user" | "acp" | "phone" | "channel";
  phoneDeviceId?: string;
  /** Which messaging app, and whether the owner or an authorized person sent it (source badge). */
  channel?: {
    platform: string;
    role: "owner" | "authorized";
    senderName?: string;
    /** Unaddressed IM group chatter was prepended: the run starts having seen untrusted content. */
    untrustedContext?: true;
  };
  forward?: MessageForward;
  /** The default Pi sent this message on the person's request (display label only). */
  dispatch?: MessageDispatch;
  routineNotice?: RoutineNotice;
  /**
   * The fix the person tapped on the default Pi's health-check card. The text stays plain words;
   * this carries the exact item and fix for the program (the repair tool reads it), never the model.
   */
  repairRequest?: { check: string; item: string; action: string };
  /** The user's answer without the prompt and option description supplied to the model. */
  questionAnswerText?: string;
  /**
   * The message whose question this answers. A messaging app follows it back to the run that
   * asked, so the continuation replies in the chat where the question was shown.
   */
  questionMessageId?: string;
  /** Internal run origin override (e.g. Pi dispatch); persisted on `runs`, never on message usage. */
  runOrigin?: RunOriginRecord;
}

/** The `usage` fields of a new user message (quote snapshot and display hints), if any. */
export function userMessageUsage(quote: MessageQuote | undefined, display?: UserMessageDisplay) {
  const usage = {
    ...(display?.phoneDeviceId ? { phoneDeviceId: display.phoneDeviceId } : {}),
    ...(display?.inputOrigin ? { inputOrigin: display.inputOrigin } : {}),
    ...(display?.channel ? { channel: display.channel } : {}),
    ...(quote ? { messageQuote: quote } : {}),
    ...(display?.forward ? { forward: display.forward } : {}),
    ...(display?.dispatch ? { dispatch: display.dispatch } : {}),
    ...(display?.repairRequest ? { repairRequest: display.repairRequest } : {}),
    ...(display?.questionAnswerText !== undefined
      ? { questionAnswerText: display.questionAnswerText }
      : {}),
    ...(display?.questionMessageId ? { questionMessageId: display.questionMessageId } : {}),
    ...(display?.routineNotice ? { systemEvent: true, routineNotice: display.routineNotice } : {}),
  };
  return Object.keys(usage).length ? { usage } : {};
}
