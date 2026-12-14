const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config')

/**
 * Metro configuration
 * https://facebook.github.io/metro/docs/configuration
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = {
  resolver: {
    extraNodeModules: {
      // crypto: require.resolve('react-native-quick-crypto'),
      // stream: require.resolve('stream-browserify'),
      buffer: require.resolve('@craftzdog/react-native-buffer'),
    },
    // 本机 fs.inotify.max_user_watches 只有 8192 且不可调高，
    // 必须把 gradle/xcode 生成的中间产物排掉，否则 Metro 打包会 ENOSPC
    blockList: [
      /node_modules\/.*\/(android|ios)\/(build|\.gradle|cxx)\/.*/,
      /\/android\/app\/build\/.*/,
      /\/android\/build\/.*/,
      /\/android\/\.gradle\/.*/,
      /\/\.git\/.*/,
    ],
  },
  transformer: {
    // release 包把 console.* 整段丢掉：既不泄露内部接口地址 / QQ cookie 调试信息，
    // 也少了可被逆向者直接 grep 的字符串。debug 包不受影响。
    minifierConfig: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
  },
}

module.exports = mergeConfig(getDefaultConfig(__dirname), config)
