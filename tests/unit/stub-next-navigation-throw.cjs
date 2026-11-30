// next/navigation 的替身(抛错版): notFound() 抛一个哨兵错误,
// 这样单测能断言「未知 slug 真的走了 notFound」, 而不是静默渲染出空白页。
const NOT_FOUND = 'NEXT_NOT_FOUND_SENTINEL';

function notFound() {
  const e = new Error(NOT_FOUND);
  e.__notFound = true;
  throw e;
}

module.exports = {
  NOT_FOUND,
  notFound,
  usePathname: () => process.env.STUB_PATHNAME || '/',
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    refresh: () => {},
    back: () => {},
    forward: () => {},
    prefetch: () => {},
  }),
  useSearchParams: () => new URLSearchParams(),
  redirect: () => {},
};
