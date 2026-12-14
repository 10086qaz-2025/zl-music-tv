// ZL-Music TV：持久化 react-native-track-player 的 node_modules 补丁。
// 该依赖是 git 依赖（github:lyswhut/react-native-track-player），patch-package 生成 diff
// 时会去比对 git 源仓库而卡住，因此这里改用幂等的字符串替换，在 npm install 后自动应用
//（见 package.json 的 postinstall）。锚点缺失时只告警不中断。
const fs = require('fs')
const path = require('path')

const BASE = path.join(
  __dirname,
  '..',
  'node_modules',
  'react-native-track-player',
  'android',
  'src',
  'main',
  'java',
  'com',
  'guichaguri',
  'trackplayer',
  'service',
)

function patch(rel, replacements) {
  const file = path.join(BASE, rel)
  if (!fs.existsSync(file)) {
    console.log('[zl-patch] SKIP (not found):', rel)
    return
  }
  let src = fs.readFileSync(file, 'utf8')
  let changed = false
  for (const [from, to] of replacements) {
    if (src.includes(to)) continue // 已打过补丁
    if (src.includes(from)) {
      src = src.replace(from, to)
      changed = true
    } else {
      console.log('[zl-patch] WARN (anchor missing):', rel)
    }
  }
  if (changed) {
    fs.writeFileSync(file, src, 'utf8')
    console.log('[zl-patch] patched:', rel)
  } else {
    console.log('[zl-patch] up-to-date:', rel)
  }
}

// 1) 方向盘 MediaButton：补 media session flags + media button receiver
patch('metadata/MetadataManager.java', [
  [
    '        session.setFlags(MediaSessionCompat.FLAG_HANDLES_QUEUE_COMMANDS);\n        session.setCallback(new ButtonEvents(service, manager));',
    '        session.setFlags(MediaSessionCompat.FLAG_HANDLES_QUEUE_COMMANDS\n            | MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS\n            | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);\n        // v1.9.48：车机方向盘控制。把 media button 事件路由到 MusicService 自身\n        //（manifest 已声明 MEDIA_BUTTON intent-filter，onStartCommand 会走 handleIntent）。\n        Intent mediaButtonIntent = new Intent(Intent.ACTION_MEDIA_BUTTON);\n        mediaButtonIntent.setClass(service, MusicService.class);\n        session.setMediaButtonReceiver(PendingIntent.getService(service, 0, mediaButtonIntent, PendingIntent.FLAG_UPDATE_CURRENT));\n        session.setCallback(new ButtonEvents(service, manager));',
  ],
])

// 2) 内置音效：固定 audio session id + getter
patch('MusicManager.java', [
  [
    '    private final MetadataManager metadata;\n    private ExoPlayback playback;\n\n    // @RequiresApi(26)',
    '    private final MetadataManager metadata;\n    private ExoPlayback playback;\n\n    // v1.9.48：固定音频会话 ID，供内置音效（Equalizer/BassBoost 等 AudioEffect）绑定。\n    // 用 static 暴露给主工程 AudioEffectModule，避免改 ExoPlayer 的对外接口。\n    private static int audioSessionId = 0;\n\n    // @RequiresApi(26)',
  ],
  [
    '        player.setTrackSelectionParameters(trackSelectionParameters);',
    '        player.setTrackSelectionParameters(trackSelectionParameters);\n        // v1.9.48：绑定固定 audio session，让内置音效只作用于本播放器（不影响车机其他声音）\n        if (audioSessionId == 0) {\n            android.media.AudioManager am = (android.media.AudioManager) service.getSystemService(android.content.Context.AUDIO_SERVICE);\n            if (am != null) audioSessionId = am.generateAudioSessionId();\n        }\n        if (audioSessionId != 0) {\n            player.setAudioSessionId(audioSessionId);\n        }',
  ],
  [
    '    public ExoPlayback getPlayback() {\n        return playback;\n    }',
    '    public ExoPlayback getPlayback() {\n        return playback;\n    }\n\n    /** v1.9.48：返回播放器的固定音频会话 ID（0 表示播放器尚未创建） */\n    public static int getAudioSessionId() {\n        return audioSessionId;\n    }',
  ],
  [
    '        boolean shouldEnableAudioOffload = options.getBoolean("audioOffload", true);',
    '        // v1.9.48：默认禁用 audio offload。车机（Android 5.1 等）走硬件 offload 直通时，\n        // Equalizer/BassBoost/Virtualizer/PresetReverb 这些软件 AudioEffect 不参与处理链，\n        // 导致「只有响度增益有反应、其余音效无效」。禁用 offload 后音频回到软件处理链，效果才生效。\n        boolean shouldEnableAudioOffload = options.getBoolean("audioOffload", false);',
  ],
])
