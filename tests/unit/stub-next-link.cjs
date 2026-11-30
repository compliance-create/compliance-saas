// next/link 的替身: 本机没有 Next 运行时, SSR 渲染时只关心 href 与 children。
const React = require('react');

function Link(props) {
  const { href, children, ...rest } = props || {};
  return React.createElement(
    'a',
    { href: typeof href === 'string' ? href : '#', ...rest },
    children,
  );
}

module.exports = Link;
module.exports.default = Link;
