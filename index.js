/**
 * @format
 */
// 最早的打点：这一行执行时，Hermes 已经完成 bundle 解析并开始跑模块代码。
// 原生侧 boot_trace.log 里「getJSBundleFile」和「[JS] index.js start」之间的差值，
// 就是「Hermes 解析 3.2MB 字节码」的耗时。
require('./src/utils/bootLog').bootLog('index.js start (bundle parsed, JS running)')
import './shim'
import './src/app'
// import './test'
// import '@/utils/errorHandle'
// import { Navigation } from 'react-native-navigation'
// import App from './App'

// Navigation.registerComponent('com.myApp.WelcomeScreen', () => App)
// Navigation.events().registerAppLaunchedListener(() => {
//   Navigation.setRoot({
//     root: {
//       stack: {
//         children: [
//           {
//             component: {
//               name: 'com.myApp.WelcomeScreen',
//             },
//           },
//         ],
//       },
//     },
//   })
// })
