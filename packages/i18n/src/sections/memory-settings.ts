// Provides the shared bilingual copy for memory management and maintenance status.
export const memorySettingsZh = {
  "memorySettings.semantic.label": "按意思找记忆",
  "memorySettings.semantic.source": "本机向量模型",
  "memorySettings.semantic.builtin": "内置模型",
  "memorySettings.semantic.off": "使用关键词查找。内置模型约 45 MB，保存在这台电脑上。",
  "memorySettings.semantic.ready": "{model} · 已为 {count} 条记忆建好索引",
  "memorySettings.semantic.inviteTitle": "让 Bot 按意思找记忆？",
  "memorySettings.semantic.inviteBody":
    "说法不一样也能找到，比如「回复用中文」和「用中文回答」。要下载约 45 MB，保存在这台电脑上，记忆不离开电脑。",
  "memorySettings.semantic.dismiss": "不用了",
  "memorySettings.semantic.accept": "好的",
  "memorySettings.semantic.downloading": "正在下载内置模型。现在仍可以按关键词查找。",
  "memorySettings.semantic.indexing": "正在为记忆建索引（{count}/{total}）。",
  "memorySettings.semantic.problem.download": "下载没有完成。检查网络后重试，或继续按关键词查找。",
  "memorySettings.semantic.problem.checksum": "下载的文件未通过校验，无法使用。请重试。",
  "memorySettings.semantic.problem.disk_full": "电脑空间不足。腾出一些空间后重试。",
  "memorySettings.semantic.problem.index": "记忆索引无法读取。可以重建索引，期间仍按关键词查找。",
  "memorySettings.semantic.problem.ollama_unavailable":
    "本机的 Ollama 向量模型暂不可用。请检查 Ollama 及其本地模型，或切回内置模型。",
  "memorySettings.semantic.problem.unsupported": "这台设备无法运行内置模型。可以继续按关键词查找。",
  "memorySettings.semantic.failed": "暂时无法更改设置。请重试。",
  "memorySettings.semantic.retry": "重试",
  "memorySettings.semantic.rebuild": "重建索引",
  "memorySettings.semantic.turnOff": "关掉",
  "memorySettings.maintenance.lastExtraction": "最近一次：{time}。",
  "memorySettings.maintenance.healthy": "记忆正常 · 最近一次记下 {time}。",
  "memorySettings.maintenance.extraction": "提炼记忆最近 {count} 次未完成：{reason}",
  "memorySettings.maintenance.organization": "整理记忆最近 {count} 次未完成：{reason}",
  "memorySettings.maintenance.no_model": "没有可用的文字模型。请在「模型与密钥」配置一个。",
  "memorySettings.maintenance.local_only_no_model":
    "已开启「只用本机模型」，但没有可用的本机模型。关闭它或在「模型与密钥」添加本机模型后重试。",
  "memorySettings.maintenance.busy": "模型服务正忙。",
  "memorySettings.maintenance.network": "网络暂不可用。",
  "memorySettings.maintenance.configuration": "模型或服务配置需要检查。",
  "memorySettings.maintenance.auth_failed": "模型密钥无效或登录已失效。",
  "memorySettings.maintenance.budget_exhausted":
    "今日记忆预算不足。每日额度将在当地时间明天零点重置。",
  "memorySettings.maintenance.draft_invalid": "模型返回的记忆格式无法读取。",
  "memorySettings.maintenance.memory_full":
    "记忆已满，新记的存不进去。打开记忆，删掉或移走一些不用的就能恢复。",
  "memorySettings.maintenance.not_saved":
    "找到的记忆没能保存：和已有记忆冲突，或要改的那条已经不在了。不影响聊天，下次对话后会再试。",
  "memorySettings.maintenance.openMemory": "打开记忆",
  "memorySettings.maintenance.failed": "记忆维护遇到未知错误。",
  "memorySettings.maintenance.fallback": "{provider} 正忙，已改用 {model} 完成。",
  "memorySettings.maintenance.fallbackPartial": "{provider} 正忙，已改用 {model} 完成部分整理。",
  "memorySettings.maintenance.modelOrder":
    "记忆维护用「模型与密钥」中的辅助模型；没有设置时用默认模型。关闭「只用本机模型」时，如果模型服务持续繁忙，相关内容可能会发送给另一家已配置的厂商。",
  "memorySettings.maintenance.raiseLimit": "调高上限",
  "memorySettings.dream.heading": "记忆整理",
  "memorySettings.dream.title": "最近一次记忆整理",
  "memorySettings.dream.summary": "合并 {merged} 组 · 退休 {retired} 条 · {proposed} 条提议",
  "memorySettings.dream.lead": "整理重复或过时的记忆",
  "memorySettings.dream.sharedNote": "共享记忆的改动由你确认。",
  "memorySettings.dream.run": "现在整理",
  "memorySettings.dream.undo": "撤销",
  "memorySettings.dream.changes": "查看改动",
  "memorySettings.dream.waiting": "提议在「等你处理」里查看。",
  "memorySettings.dream.options": "高级",
  "memorySettings.dream.automatic": "自动整理",
  "memorySettings.dream.automaticNote": "聊天结束、电脑空闲时自动整理。整理多少由 Pi Bot 决定。",
  "memorySettings.dream.localOnly": "只用本机模型",
  "memorySettings.dream.localOnlyNote":
    "记忆整理只用本机模型。没有本机模型时，只做不需要模型的整理。",
  "memorySettings.dream.budget": "每次预算（美元）",
  "memorySettings.dream.budgetNote": "单次整理的费用上限",
  "memorySettings.dream.dailyLimit": "每日上限（美元）",
  "memorySettings.dream.dailyUsage": "今天已用 {used} / {limit}",
  "memorySettings.dream.budgetUpdated": "已调整，下次整理按新预算。",
  "memorySettings.dream.budgetInvalid": "请输入 $0–$100，保留至多两位小数。",
  "memorySettings.dream.empty": "这一轮没有需要整理的记忆。",
  "memorySettings.dream.busy": "正在聊天或整理记忆，请稍后再试。",
  "memorySettings.dream.diskFull": "磁盘空间不足。清出一些空间后，点「现在整理」继续。",
  "memorySettings.dream.failed": "未能完成这次操作。记忆有更新时，请重新查看改动。",
  "memorySettings.dream.runFailed":
    "整理遇到错误。检查模型设置或连接后，点「现在整理」继续。已完成的改动已保留。",
  "memorySettings.dream.noModel":
    "没有可用的文字模型。请在「模型与密钥」配置一个，再点「现在整理」。",
  "memorySettings.dream.programOnly": "没有本机模型，只做了不需要模型的整理。",
  "memorySettings.dream.programOnlyWithoutModel": "没有可用的模型，只做了不需要模型的整理。",
  "memorySettings.dream.localOnlyNoModel":
    "已开启「只用本机模型」，但没有可用的本机模型。关闭它或在「模型与密钥」添加本机模型后，再点「现在整理」。",
  "memorySettings.dream.runStopped": "整理未完成。{reason} 已完成的改动已保留。",
  "memorySettings.dream.limited": "本次预算已用完。下次从剩余记忆继续。",
  "memorySettings.dream.dailyLimited": "今日记忆预算不足。预算恢复后从剩余记忆继续。",
  "memorySettings.dream.interrupted": "整理已暂停。下次从剩余记忆继续。",
  "memorySettings.sortIntoPlace": "整理归位",
  "memorySettings.sortLead": "用模型将工作记忆归回来源 Bot，保留个人偏好；移动前由你逐条确认。",
  "memorySettings.sortProgress": "正在整理：已检查 {processed} / {total} 条…",
  "memorySettings.sortResult": "{count} 条移动提议已生成，请到「等你处理」确认。",
  "memorySettings.sortEmpty": "没有需要移动的记忆。",
  "memorySettings.sortBusy": "正在聊天或整理记忆，请稍后再试。",
  "memorySettings.sort.cancelled": "整理已取消，已生成的提议仍可确认。",
  "memorySettings.sort.limited":
    "已达到本次整理的时间、内容或用量上限，剩余记忆未处理。已生成的提议仍可确认。",
  "memorySettings.sort.failed": "整理未完成，请检查模型和连接后重试。已生成的提议仍可确认。",
  "memorySettings.sort.noModel":
    "没有可用的文字模型。请在「模型与密钥」配置一个，再点「整理归位」。已生成的提议仍可确认。",
  "memorySettings.sort.localOnlyNoModel":
    "已开启「只用本机模型」，但没有可用的本机模型。关闭它或在「模型与密钥」添加本机模型后，再点「整理归位」。已生成的提议仍可确认。",
  "memorySettings.sort.busyProvider": "模型服务正忙，稍后再试（已生成的提议仍可确认）",
  "memorySettings.sort.network": "网络暂不可用，请在连接恢复后重试（已生成的提议仍可确认）",
  "memorySettings.sort.unknown": "{reason} 已生成的提议仍可确认。",
  "memorySettings.projectFileChanged": "AGENTS.md 在提议之后被改过，没有写入。请重新整理后再确认。",
  "memorySettings.projectTargetInvalid":
    "项目里的 AGENTS.md 不是普通文件（可能是链接），没有写入。",
  "memorySettings.moveCopyRequired":
    "请先确认 Bot 中的新增或改写提议，再删除「关于你」中的副本。副本已修改或归档时请先核对。",
  "memorySettings.moveRestoreRequired":
    "请先撤销「关于你」中的删除操作，恢复共享副本，再撤销 Bot 副本。",

  "projectMemory.open": "这个文件夹的项目记忆",
  "projectMemory.title": "项目记忆 · {name}",
  "projectMemory.titleGeneric": "项目记忆",
  "projectMemory.lead":
    "在这个文件夹里工作的所有 Bot 和群共用；只存在这台电脑上，不会写进项目文件。",
  "projectMemory.empty":
    "还没有项目记忆。在这个文件夹里工作时，Bot 记下的项目约定、构建命令和目录结构会出现在这里。",
  "memorySettings.panelLead": "这些记忆只供当前 Bot 或群参考，随时可以改。",
  "memorySettings.add": "＋ 添加",
  "memorySettings.addOne": "添加一条",
  "memorySettings.emptyUser": "还没有关于你的记忆",
  "memorySettings.emptyArchive": "还没有已归档的记忆",
  "memorySettings.emptyGuide": "和 Bot 聊天时说「记住我喜欢…」，也可以在这里自己添加。",
  "memorySettings.moreMenu": "更多 ▾",
  "memorySettings.archive": "移到已归档",
  "memorySettings.restore": "恢复",
  "memorySettings.actions": "记忆操作",
  "memorySettings.rememberedBy": "{name} 记的",
  "memorySettings.addedByYou": "你添加的",
  "memorySettings.edits": "改过 {count} 次",
  "memorySettings.deleted": "已删除一条记忆",
  "memorySettings.archiveView": "当前或已归档",
  "memorySettings.activeCount": "当前 {count}",
  "memorySettings.archivedCount": "已归档 {count}",

  "memorySettings.title": "记忆",
  "memorySettings.unusedSummary": "90 天内未推测到使用：{count} 条",
  "memorySettings.aboutYouLead": "所有 Bot 都会参考这些；只存在这台电脑上，随时可以改。",
  "memorySettings.lead": "管理这台设备上的记忆。记忆是参考资料，不会授予权限。",
  "memorySettings.scope": "记忆归属",
  "memorySettings.user": "用户（所有 Bot 共用）",
  "memorySettings.bot": "Bot 记忆",
  "memorySettings.group": "群共享记忆",
  "memorySettings.archivedOwner": "已归档",
  "memorySettings.open": "管理记忆",
  "memorySettings.collapse": "收起记忆",
  "memorySettings.state": "显示范围",
  "memorySettings.all": "全部（含归档）",
  "memorySettings.active": "当前使用",
  "memorySettings.archived": "已归档",
  "memorySettings.reference": "参考",
  "memorySettings.referenceHint": "参考记忆不会每次都带上，聊到相关的内容时才自动调出。",
  "memorySettings.referenceCount": "参考 {count}",
  "memorySettings.residentCount": "常驻 {count}",
  "memorySettings.makeResident": "设为常驻",
  "memorySettings.makeReference": "移到参考",
  "memorySettings.residentFull":
    "常驻记忆已满（最多 100 条、8,000 字）。先把一些常驻记忆移到参考，再试一次。",
  "memorySettings.search": "搜索记忆",
  "memorySettings.searchEmpty": "没有找到包含这些字的记忆。",
  "memorySettings.empty": "这个范围还没有记忆。",
  "memorySettings.more": "加载更多",
  "memorySettings.previous": "上一页",
  "memorySettings.next": "下一页",
  "memorySettings.undoable": "可撤销的记忆操作",
  "memorySettings.undoNote": "包含已删除的记忆；仅显示仍有快照且没有后续冲突的操作。",
  "memorySettings.undoEmpty": "这一页没有仍可撤销的操作。",
  "memorySettings.undo": "撤销此操作",
  "memorySettings.refresh": "刷新",
  "memorySettings.failed": "未能完成操作，请检查连接后重试。",
  "memorySettings.notebookFull":
    "要放进去的记忆已满（常驻和参考都放不下）。先删掉一些不用的记忆，再试一次。",
  "memorySettings.unavailable": "这条记忆或它所属的 Bot 已经不在了。列表已刷新，请核对后再试。",
  "memorySettings.pending": "待确认的记忆",
  "memorySettings.summary": "当前 {active} 条 · 归档 {archived} 条 · 很久没用到 {unused} 条",
  "memorySettings.organize": "需要整理：一些记忆已归档，仍可按需召回。",
  "memorySettings.unused": "90 天内未推测到使用",
  "memorySettings.recallUsed": "推测最近用到：{date} · {used}/{injected} 轮",
  "memorySettings.recallUnused": "已注入 {injected} 轮，尚未推测到使用",
  "memorySettings.recallUnavailable": "使用度量尚无数据",
  "memorySettings.used": "最近使用：{date} · 合并使用批次 {count}",
  "memorySettings.neverUsed": "尚无使用记录",
  "memorySettings.created": "创建于 {date}",
  "memorySettings.updated": "修改于 {date}",
  "memorySettings.details": "来源与历史",
  "memorySettings.source": "来源：{bot} · {conversation} · {date}",
  "memorySettings.manual": "你自己添加的，或来源已不在",
  "memorySettings.sourceManual": "来源：你自己添加的 · {date}",
  "memorySettings.sourceManualUndated": "来源：你自己添加的",
  "memorySettings.baseline": "升级时已有版本（更早的修改未记录）",
  "memorySettings.historyNote": "下面是每次修改的内容。删掉这条记忆时，修改记录也一起删掉。",
  "memorySettings.category": "分类",
  "memorySettings.text": "记忆内容",
  "memorySettings.edit": "编辑",
  "memorySettings.delete": "删除",
  "memorySettings.clear": "清空全部…",
  "memorySettings.clearConfirm":
    "清空此范围的全部记忆（含归档）及其修改历史？待确认的提议也会被清理。此操作不能恢复。",
  "memorySettings.deleteConfirm": "删除这条记忆及其修改历史？",
  "memorySettings.export": "导出为 Markdown",
  "memorySettings.import": "从 Markdown 导入…",
  "memorySettings.transferNote":
    "导出当前归属的全部记忆（含归档），最多 2000 条、1 MiB；导入只接受 Pi Bot 导出格式，逐条确认后保存到当前归属，重复项跳过。来源和历史不随文件导入。",
  "memorySettings.invalidImport":
    "文件无效或超过限制。请选择 Pi Bot 导出的 Markdown（最多 1 MiB、2000 条）。",
  "memorySettings.importReview": "导入 {current} / {total}：确认保存到当前归属",
  "memorySettings.acceptImport": "确认这一条",
  "memorySettings.skipImport": "跳过这一条",
  "memorySettings.cancelImport": "结束导入",
  "memorySettings.importResult":
    "已保存 {added} 条 · 重复跳过 {duplicate} 条 · 手动跳过 {skipped} 条",
  "memorySettings.conflict": "记忆已被其他操作修改，已重新获取最新内容，请核对后重试。",
  "memorySettings.exportLimit": "导出超过 2000 条或 1 MiB 限制，未生成文件；请选择较小的归属范围。",
} as const;
export const memorySettingsEn = {
  "memorySettings.semantic.label": "Find memories by meaning",
  "memorySettings.semantic.source": "Local embedding model",
  "memorySettings.semantic.builtin": "Built-in model",
  "memorySettings.semantic.off":
    "Uses keywords. The built-in model is about 45 MB and is stored on this computer.",
  "memorySettings.semantic.ready": "{model} · {count} memories indexed",
  "memorySettings.semantic.inviteTitle": "Let your Bot find memories by meaning?",
  "memorySettings.semantic.inviteBody":
    "Find matches with different wording, such as “reply in Chinese” and “answer in Chinese.” This downloads about 45 MB to this computer. Your memories stay here.",
  "memorySettings.semantic.dismiss": "No thanks",
  "memorySettings.semantic.accept": "Sounds good",
  "memorySettings.semantic.downloading":
    "Downloading the built-in model. Keyword search is still available.",
  "memorySettings.semantic.indexing": "Indexing memories ({count}/{total}).",
  "memorySettings.semantic.problem.download":
    "The download did not finish. Check your connection and retry, or keep using keyword search.",
  "memorySettings.semantic.problem.checksum":
    "The downloaded file failed verification and could not be used. Try downloading it again.",
  "memorySettings.semantic.problem.disk_full": "Your disk is full. Free up some space and retry.",
  "memorySettings.semantic.problem.index":
    "The memory index could not be read. You can rebuild it and keep using keyword search meanwhile.",
  "memorySettings.semantic.problem.ollama_unavailable":
    "The local Ollama embedding model is unavailable. Check Ollama and its models, or switch to the built-in model.",
  "memorySettings.semantic.problem.unsupported":
    "This device cannot run the built-in model. You can keep using keyword search.",
  "memorySettings.semantic.failed": "The setting could not be changed. Try again.",
  "memorySettings.semantic.retry": "Retry",
  "memorySettings.semantic.rebuild": "Rebuild index",
  "memorySettings.semantic.turnOff": "Turn off",
  "memorySettings.maintenance.lastExtraction": "Last attempt: {time}.",
  "memorySettings.maintenance.healthy": "Memory is healthy · Last saved {time}.",
  "memorySettings.maintenance.extraction":
    "Recent unfinished extraction attempts ({count}): {reason}",
  "memorySettings.maintenance.organization":
    "Recent unfinished organization attempts ({count}): {reason}",
  "memorySettings.maintenance.no_model": "No text model is available. Set one in Models and keys.",
  "memorySettings.maintenance.local_only_no_model":
    "Local-only is on, but no local model is available. Turn it off or add a local model in Models and keys, then retry.",
  "memorySettings.maintenance.busy": "The model service is busy.",
  "memorySettings.maintenance.network": "The network is temporarily unavailable.",
  "memorySettings.maintenance.configuration": "The model or service configuration needs attention.",
  "memorySettings.maintenance.auth_failed":
    "The model API key is invalid or the sign-in has expired.",
  "memorySettings.maintenance.budget_exhausted":
    "There’s not enough memory budget left under the daily limit. It resets tonight at local midnight.",
  "memorySettings.maintenance.draft_invalid":
    "The model returned a memory draft that could not be read.",
  "memorySettings.maintenance.memory_full":
    "Memory is full, so new notes can't be saved. Open memory and delete or move some you no longer need.",
  "memorySettings.maintenance.not_saved":
    "The notes it found couldn't be saved: they conflicted with existing memories, or the note to change was gone. Chats aren't affected; it tries again after the next conversation.",
  "memorySettings.maintenance.openMemory": "Open memory",
  "memorySettings.maintenance.failed": "Memory maintenance failed for an unknown reason.",
  "memorySettings.maintenance.fallback": "{provider} was busy — finished with {model}",
  "memorySettings.maintenance.fallbackPartial":
    "{provider} was busy — completed part of the cleanup with {model}",
  "memorySettings.maintenance.modelOrder":
    "Memory maintenance uses the auxiliary model from Models and keys, or the default model when none is set. With local-only off, a busy model service can cause maintenance to send the relevant content to another configured provider.",
  "memorySettings.maintenance.raiseLimit": "Raise limit",
  "memorySettings.dream.heading": "Memory cleanup",
  "memorySettings.dream.title": "Latest memory cleanup",
  "memorySettings.dream.summary": "{merged} merged · {retired} retired · {proposed} proposals",
  "memorySettings.dream.lead": "Tidy saved memories",
  "memorySettings.dream.sharedNote": "Approve changes to shared memories.",
  "memorySettings.dream.run": "Clean up now",
  "memorySettings.dream.undo": "Undo",
  "memorySettings.dream.changes": "View changes",
  "memorySettings.dream.waiting": "Review proposals in Waiting for you.",
  "memorySettings.dream.options": "Advanced",
  "memorySettings.dream.automatic": "Organize automatically",
  "memorySettings.dream.automaticNote":
    "Pi Bot decides how much to organize when chats end and the computer is idle.",
  "memorySettings.dream.localOnly": "Use only a local model",
  "memorySettings.dream.localOnlyNote":
    "Memory organization uses local models only. If none are available, Pi Bot does the organizing that needs no model.",
  "memorySettings.dream.budget": "Budget per run (USD)",
  "memorySettings.dream.budgetNote": "Maximum cost of a single cleanup",
  "memorySettings.dream.dailyLimit": "Daily limit (USD)",
  "memorySettings.dream.dailyUsage": "Used today: {used} of {limit}",
  "memorySettings.dream.budgetUpdated": "Updated. The next run uses the new budget.",
  "memorySettings.dream.budgetInvalid": "Enter $0–$100 in whole cents.",
  "memorySettings.dream.empty": "No memories needed cleanup this time.",
  "memorySettings.dream.busy": "Chat or memory maintenance is busy. Try again shortly.",
  "memorySettings.dream.diskFull":
    "The disk is full. Free some space and choose Organize now to continue.",
  "memorySettings.dream.failed":
    "Could not complete the operation. If memories changed, review the latest changes.",
  "memorySettings.dream.runFailed":
    "Cleanup stopped. Check the model settings or connection, then choose Clean up now to continue. Completed changes were kept.",
  "memorySettings.dream.noModel":
    "No text model is available. Set one in Models and keys, then choose Clean up now.",
  "memorySettings.dream.programOnly":
    "No local model was available. Pi Bot completed the organizing that needs no model.",
  "memorySettings.dream.programOnlyWithoutModel":
    "Pi Bot completed the organizing that needs no model. No text model was available.",
  "memorySettings.dream.localOnlyNoModel":
    "Local-only is on, but no local model is available. Turn it off or add a local model in Models and keys, then choose Clean up now.",
  "memorySettings.dream.runStopped": "Cleanup stopped. {reason} Completed changes were kept.",
  "memorySettings.dream.limited":
    "This run reached its budget. Cleanup will continue with the remaining memories next time.",
  "memorySettings.dream.dailyLimited":
    "Today’s memory budget is too low. Cleanup will continue with the remaining memories when the budget is available.",
  "memorySettings.dream.interrupted":
    "Cleanup paused. It will continue with the remaining memories next time.",
  "memorySettings.sortIntoPlace": "Sort into place",
  "memorySettings.sortLead":
    "Use the model to return work memories to their source Bot and keep personal preferences shared; confirm each move.",
  "memorySettings.sortProgress": "Sorting: checked {processed} / {total} memories…",
  "memorySettings.sortResult": "{count} move proposals created. Confirm them in Waiting for you.",
  "memorySettings.sortEmpty": "No memories need moving.",
  "memorySettings.sortBusy": "Chat or memory maintenance is busy. Try again shortly.",
  "memorySettings.sort.cancelled":
    "Sorting cancelled. Proposals already created are still available to confirm.",
  "memorySettings.sort.limited":
    "This run reached its time, content or usage limit. Remaining memories were not processed; created proposals are still available.",
  "memorySettings.sort.failed":
    "Sorting could not finish. Check the model and connection, then retry. Created proposals are still available.",
  "memorySettings.sort.noModel":
    "No text model is available. Set one in Models and keys, then choose Sort into place. Created proposals are still available.",
  "memorySettings.sort.localOnlyNoModel":
    "Local-only is on, but no local model is available. Turn it off or add a local model in Models and keys, then choose Sort into place. Created proposals are still available.",
  "memorySettings.sort.busyProvider":
    "The model service is busy — try again shortly (suggestions already made can still be confirmed)",
  "memorySettings.sort.network":
    "The network is temporarily unavailable — try again when connected (suggestions already made can still be confirmed)",
  "memorySettings.sort.unknown": "{reason} Created proposals are still available to confirm.",
  "memorySettings.projectFileChanged":
    "AGENTS.md changed after this proposal was made, so nothing was written. Sort again, then confirm.",
  "memorySettings.projectTargetInvalid":
    "The project's AGENTS.md is not a regular file (it may be a link), so nothing was written.",
  "memorySettings.moveCopyRequired":
    "Confirm the Bot add or rewrite first, then delete the About you copy. Check the Bot copy if it was changed or archived.",
  "memorySettings.moveRestoreRequired":
    "Undo the About you deletion first to restore the shared copy, then undo the Bot copy.",

  "projectMemory.open": "Project memory for this folder",
  "projectMemory.title": "Project memory · {name}",
  "projectMemory.titleGeneric": "Project memory",
  "projectMemory.lead":
    "Shared by every Bot and group working in this folder. Stored only on this computer, never written into project files.",
  "projectMemory.empty":
    "No project memory yet. Conventions, build commands and layout that Bots note while working in this folder appear here.",
  "memorySettings.panelLead": "These memories are for this Bot or group. Edit them any time.",
  "memorySettings.add": "+ Add",
  "memorySettings.addOne": "Add a memory",
  "memorySettings.emptyUser": "No memories about you yet",
  "memorySettings.emptyArchive": "No archived memories yet",
  "memorySettings.emptyGuide":
    "Tell a Bot “Remember that I prefer…” in a chat, or add a memory here.",
  "memorySettings.moreMenu": "More ▾",
  "memorySettings.archive": "Move to archive",
  "memorySettings.restore": "Restore",
  "memorySettings.actions": "Memory actions",
  "memorySettings.rememberedBy": "Remembered by {name}",
  "memorySettings.addedByYou": "Added by you",
  "memorySettings.edits": "Edited {count} times",
  "memorySettings.deleted": "Memory deleted",
  "memorySettings.archiveView": "Active or archived",
  "memorySettings.activeCount": "Active {count}",
  "memorySettings.archivedCount": "Archived {count}",

  "memorySettings.title": "Memory",
  "memorySettings.unusedSummary": "No inferred use in 90 days: {count}",
  "memorySettings.aboutYouLead":
    "All Bots refer to these memories. Stored on this computer; edit them any time.",
  "memorySettings.lead":
    "Manage memories on this device. Memories are reference material and never grant permission.",
  "memorySettings.scope": "Memory owner",
  "memorySettings.user": "User (shared by all Bots)",
  "memorySettings.bot": "Bot memory",
  "memorySettings.group": "Shared group memory",
  "memorySettings.archivedOwner": "Archived",
  "memorySettings.open": "Manage memories",
  "memorySettings.collapse": "Collapse memories",
  "memorySettings.state": "Show",
  "memorySettings.all": "All, including archived",
  "memorySettings.active": "Active",
  "memorySettings.archived": "Archived",
  "memorySettings.reference": "Reference",
  "memorySettings.referenceHint":
    "Reference memories aren't sent every time; they come up when a chat touches on them.",
  "memorySettings.referenceCount": "Reference {count}",
  "memorySettings.residentCount": "Always-on {count}",
  "memorySettings.makeResident": "Keep in every chat",
  "memorySettings.makeReference": "Move to reference",
  "memorySettings.residentFull":
    "Always-on memory is full (100 notes, 8,000 characters). Move some to reference, then try again.",
  "memorySettings.search": "Search memories",
  "memorySettings.searchEmpty": "No memories contain those words.",
  "memorySettings.empty": "No memories in this scope yet.",
  "memorySettings.more": "Load more",
  "memorySettings.previous": "Previous page",
  "memorySettings.next": "Next page",
  "memorySettings.undoable": "Undo memory changes",
  "memorySettings.undoNote":
    "Includes deleted memories. Only operations with a retained snapshot and no later conflict are shown.",
  "memorySettings.undoEmpty": "No operations on this page can still be undone.",
  "memorySettings.undo": "Undo this operation",
  "memorySettings.refresh": "Refresh",
  "memorySettings.failed": "Could not complete the operation. Check the connection and retry.",
  "memorySettings.notebookFull":
    "The memory it goes into is full (always-on and reference both). Delete some memories you no longer need, then try again.",
  "memorySettings.unavailable":
    "That memory or the Bot it belongs to is no longer there. The list has been refreshed; check it and try again.",
  "memorySettings.pending": "Pending memories",
  "memorySettings.summary":
    "{active} active · {archived} archived · {unused} unused for a long time",
  "memorySettings.organize":
    "Needs organization: some memories are archived and can still be recalled when relevant.",
  "memorySettings.unused": "No inferred use in 90 days",
  "memorySettings.recallUsed": "Last inferred use: {date} · {used}/{injected} runs",
  "memorySettings.recallUnused": "Injected in {injected} runs; no inferred use yet",
  "memorySettings.recallUnavailable": "Usage measurements unavailable",
  "memorySettings.used": "Last used: {date} · {count} merged usage batches",
  "memorySettings.neverUsed": "No usage recorded yet",
  "memorySettings.created": "Created {date}",
  "memorySettings.updated": "Updated {date}",
  "memorySettings.details": "Sources and edit history",
  "memorySettings.source": "Source: {bot} · {conversation} · {date}",
  "memorySettings.manual": "Added by you, or the source is gone",
  "memorySettings.sourceManual": "Source: added by you · {date}",
  "memorySettings.sourceManualUndated": "Source: added by you",
  "memorySettings.baseline": "Existing version at upgrade (earlier edits were not recorded)",
  "memorySettings.historyNote":
    "Each change is listed below. Deleting this memory deletes its change history too.",
  "memorySettings.category": "Category",
  "memorySettings.text": "Memory text",
  "memorySettings.edit": "Edit",
  "memorySettings.delete": "Delete",
  "memorySettings.clear": "Clear all…",
  "memorySettings.clearConfirm":
    "Clear all memories in this scope, including archived memories and their history? Pending proposals will also be cleared. This cannot be undone.",
  "memorySettings.deleteConfirm": "Delete this memory and its edit history?",
  "memorySettings.export": "Export Markdown",
  "memorySettings.import": "Import Markdown…",
  "memorySettings.transferNote":
    "Export all memories in the selected scope, including archived (up to 2000 entries / 1 MiB). Import only accepts Pi Bot exports and confirms each entry before saving to this scope; duplicates are skipped. Sources and history are not imported.",
  "memorySettings.invalidImport":
    "Invalid file or size limit exceeded. Choose a Pi Bot Markdown export (up to 1 MiB / 2000 entries).",
  "memorySettings.importReview": "Import {current} / {total}: confirm saving to this scope",
  "memorySettings.acceptImport": "Confirm this entry",
  "memorySettings.skipImport": "Skip this entry",
  "memorySettings.cancelImport": "End import",
  "memorySettings.importResult":
    "{added} saved · {duplicate} duplicates skipped · {skipped} skipped manually",
  "memorySettings.conflict": "Memory was changed elsewhere. Review the latest content and retry.",
  "memorySettings.exportLimit":
    "Export exceeds 2000 entries or 1 MiB; no file was generated. Select a smaller scope.",
} as const;
