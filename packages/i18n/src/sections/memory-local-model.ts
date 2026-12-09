export const memoryLocalZh = {
  "memoryLocal.checking": "正在检查这台电脑的本机模型…",
  "memoryLocal.ready": "本机模型已就绪",
  "memoryLocal.readyNote": "记忆整理会使用 {model}，记忆留在这台电脑上。",
  "memoryLocal.configure": "找到可以整理记忆的本机模型",
  "memoryLocal.configureNote": "使用 {model} 整理记忆。你的聊天模型设置不变。",
  "memoryLocal.stopped": "Ollama 已安装，还没运行",
  "memoryLocal.stoppedNote": "打开 Ollama 后，Pi Bot 会继续检查本机模型。",
  "memoryLocal.no_model": "Ollama 正在运行，可以下载模型",
  "memoryLocal.no_modelNote": "推荐 {model}，约 {size}。同意后由 Ollama 下载，记忆留在这台电脑上。",
  "memoryLocal.missing": "还没有安装 Ollama",
  "memoryLocal.missingNote":
    "Ollama 可以在电脑上运行模型。安装后推荐下载约 {size} 的模型，记忆留在电脑上。打开 Ollama 后，Pi Bot 会自动继续。",
  "memoryLocal.downloading": "正在下载本机模型",
  "memoryLocal.downloadingNote": "{model} · {progress}% · 约 {size}",
  "memoryLocal.failed": "本机模型下载没有完成",
  "memoryLocal.failedNote": "检查网络和磁盘空间后可以重试。现在仍可整理记忆。",
  "memoryLocal.action.configure": "使用这个模型",
  "memoryLocal.action.open": "打开 Ollama",
  "memoryLocal.action.help": "打开 Ollama 官网",
  "memoryLocal.action.download": "同意下载",
  "memoryLocal.action.cancel": "取消下载",
  "memoryLocal.compact": "这台电脑使用较小的模型，整理可能需要多一点时间。",
  "memoryLocal.consent": "让 Ollama 联网下载约 {size} 的模型？这一步只下载模型，记忆不会离开电脑。",
  "memoryLocal.error": "这次没有成功。请确认 Ollama 已启动，然后重试。",
} as const;

export const memoryLocalEn = {
  "memoryLocal.checking": "Checking for a model on this computer…",
  "memoryLocal.ready": "A local model is ready",
  "memoryLocal.readyNote":
    "Memory organization will use {model}. Your memories stay on this computer.",
  "memoryLocal.configure": "Found a local model for memory",
  "memoryLocal.configureNote":
    "Use {model} for memory organization. Your chat model settings stay the same.",
  "memoryLocal.stopped": "Ollama is installed and closed",
  "memoryLocal.stoppedNote": "Pi Bot will check for a local model when Ollama opens.",
  "memoryLocal.no_model": "Ollama is ready to download a model",
  "memoryLocal.no_modelNote":
    "{model} is recommended, about {size}. Ollama downloads it when you agree. Your memories stay on this computer.",
  "memoryLocal.missing": "Ollama isn't installed",
  "memoryLocal.missingNote":
    "Ollama runs models on this computer. The recommended model needs about {size}. Your memories stay here. Pi Bot will continue when Ollama opens.",
  "memoryLocal.downloading": "Downloading a local model",
  "memoryLocal.downloadingNote": "{model} · {progress}% · about {size}",
  "memoryLocal.failed": "The local model download stopped",
  "memoryLocal.failedNote":
    "Check the connection and free disk space, then try again. You can still organize memories.",
  "memoryLocal.action.configure": "Use this model",
  "memoryLocal.action.open": "Open Ollama",
  "memoryLocal.action.help": "Open Ollama website",
  "memoryLocal.action.download": "Agree and download",
  "memoryLocal.action.cancel": "Cancel download",
  "memoryLocal.compact":
    "This computer uses a smaller model. Organizing memories may take a little longer.",
  "memoryLocal.consent":
    "Let Ollama download a model of about {size}? The download leaves your memories on this computer.",
  "memoryLocal.error": "That didn't work. Check that Ollama is running, then try again.",
} as const;
