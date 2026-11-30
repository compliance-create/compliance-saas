// 微信小程序登录 / 公众号 OAuth
//
// jscode2session 流程: 小程序前端 wx.login() -> 拿到 code ->
// 后端用 code + AppID + AppSecret 换 openid / session_key
//
// 公众号扫码: 用户扫码 -> 微信回调 -> 拿到 code -> 同样换 openid

import crypto from 'node:crypto';
import { mockAllowed } from './mock-gate';

export async function code2Session(code: string, isMini = false) {
  const appId = isMini ? process.env.WECHAT_MINI_APP_ID : process.env.WECHAT_MP_APP_ID;
  const appSecret = isMini ? process.env.WECHAT_MINI_APP_SECRET : process.env.WECHAT_MP_APP_SECRET;
  // ⚠ 2026-10-25: mock 分支必须显式开启且生产禁用。
  // 否则 openid 完全由请求里的 code 决定, 攻击者可无限造号(每个白送一份试用)。
  if (mockAllowed()) {
    return mockCode2Session(code, isMini);
  }
  if (!appId || !appSecret) {
    throw new Error('WECHAT_MP_NOT_CONFIGURED: 微信登录未配置 WECHAT_MP_APP_ID / WECHAT_MP_APP_SECRET');
  }
  if (appId.startsWith('mock')) {
    throw new Error('WECHAT_MP_NOT_CONFIGURED: 微信 AppID 仍是 mock 值, 不能用于真实登录');
  }
  const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${appId}&secret=${appSecret}&js_code=${code}&grant_type=authorization_code`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`wechat jscode2session http ${resp.status}`);
  const data = (await resp.json()) as {
    openid?: string;
    unionid?: string;
    session_key?: string;
    errcode?: number;
    errmsg?: string;
  };
  if (data.errcode) throw new Error(`wechat err: ${data.errcode} ${data.errmsg}`);
  return data as { openid: string; unionid?: string; session_key: string };
}

function mockCode2Session(code: string, isMini: boolean) {
  return {
    openid: `mock_openid_${isMini ? 'mini' : 'mp'}_${code}`,
    session_key: 'mock_session_key_' + crypto.randomBytes(8).toString('hex'),
    unionid: `mock_unionid_${code}`,
  };
}
