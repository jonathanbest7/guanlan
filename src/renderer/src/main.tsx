import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { bootstrap } from './bootstrap.ts';
import { message } from './lib/bridge.ts';
import './index.css';

const mount = document.getElementById('root');
if (!mount) throw new Error('找不到挂载点 #root');

// 启动流程不放进组件：React 的开发模式会重复执行 effect，而订阅与持久化只能建立一次
void bootstrap().catch((error: unknown) => {
  console.error('[guanlan]', error);
  document.body.replaceChildren(document.createTextNode(`观澜启动失败：${message(error)}`));
});

createRoot(mount).render(<App />);
