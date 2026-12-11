import {
  type Bot,
  type BufferedEvent,
  Events,
  type Group,
  type GroupTask,
  type MethodResults,
  type ModelOverride,
  type ThinkingLevel,
} from "@pibot/protocol";

export function legacyThinkingLevel(level: ThinkingLevel): ThinkingLevel {
  return level === "xhigh" || level === "max" ? "high" : level;
}

// The gateway owns these parsed result copies. Only change typed protocol fields: chat text,
// tool arguments, model IDs and arbitrary JSON can also contain the string "max".
function bot(value: Pick<Bot, "thinkingLevel" | "thinkingPreference">) {
  value.thinkingLevel = legacyThinkingLevel(value.thinkingLevel);
  if (value.thinkingPreference)
    value.thinkingPreference = legacyThinkingLevel(value.thinkingPreference);
}

function override(value?: ModelOverride) {
  if (value?.thinkingLevel) value.thinkingLevel = legacyThinkingLevel(value.thinkingLevel);
}

function topic(value: { modelOverride?: ModelOverride }) {
  override(value.modelOverride);
}

function task(value: GroupTask) {
  override(value.modelOverride);
  override(value.inheritedModelOverride);
}

function group(value: Group) {
  override(value.topicModelOverride);
}

type Projections = { [K in keyof MethodResults]?: (value: MethodResults[K]) => void };
const results: Projections = {
  "bots.list": (rows) => rows.forEach(bot),
  "bots.profile": (value) => bot(value.bot),
  "bots.update": bot,
  "topics.list": (rows) => rows.forEach(topic),
  "topics.create": topic,
  "topics.switch": topic,
  "groups.topics.list": (rows) => rows.forEach(topic),
  "groups.tasks": (rows) => rows.forEach(task),
  "groups.taskModel.set": task,
  "groups.tasks.resolve": task,
  "groups.list": (rows) => rows.forEach(group),
  "groups.get": group,
  "groups.create": group,
  "groups.update": group,
  "groups.addMember": group,
  "groups.removeMember": group,
  "groups.topics.create": group,
  "groups.topics.switch": group,
  "models.list": (rows) => {
    for (const model of rows) {
      if (model.thinkingLevels)
        model.thinkingLevels = [...new Set(model.thinkingLevels.map(legacyThinkingLevel))];
    }
  },
  "audit.list": (rows) => {
    for (const { detail } of rows) {
      if (detail.thinkingLevel) detail.thinkingLevel = legacyThinkingLevel(detail.thinkingLevel);
      if (detail.dispatchThinking)
        detail.dispatchThinking = legacyThinkingLevel(detail.dispatchThinking);
    }
  },
};

export function projectLegacyResult<K extends keyof MethodResults>(
  method: K,
  value: MethodResults[K],
) {
  results[method]?.(value);
}

export function legacyThinkingEvent(event: BufferedEvent): BufferedEvent {
  if (event.method !== "group.task") return event;
  const payload = Events["group.task"].parse(event.params.payload);
  task(payload.task);
  return { ...event, params: { ...event.params, payload } };
}

// Fields added after phones learned extended thinking; a phone without the `inheritedModels`
// flag parses tasks and audit details strictly and would reject the whole result.
function withoutInherited(value: GroupTask) {
  delete value.inheritedModelOverride;
}

const inheritanceResults: Projections = {
  "groups.tasks": (rows) => rows.forEach(withoutInherited),
  "groups.taskModel.set": withoutInherited,
  "groups.tasks.resolve": withoutInherited,
  "audit.list": (rows) => {
    for (const { detail } of rows) delete detail.thinkingLevel;
  },
};

export function projectLegacyInheritanceResult<K extends keyof MethodResults>(
  method: K,
  value: MethodResults[K],
) {
  inheritanceResults[method]?.(value);
}

export function legacyInheritanceEvent(event: BufferedEvent): BufferedEvent {
  if (event.method !== "group.task") return event;
  const payload = Events["group.task"].parse(event.params.payload);
  withoutInherited(payload.task);
  return { ...event, params: { ...event.params, payload } };
}
