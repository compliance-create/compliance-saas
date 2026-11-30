// next/navigation 的替身: 本机没有 Next 运行时, 只需要一个固定 pathname。
const React = require('react');

module.exports = {
  usePathname: () => process.env.STUB_PATHNAME || '/dashboard/finance',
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
  notFound: () => {},
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [],
};
