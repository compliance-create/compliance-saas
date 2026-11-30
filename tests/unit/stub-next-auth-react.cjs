// next-auth/react 的替身: 侧边栏只用 signOut。
module.exports = {
  signOut: () => {},
  signIn: () => {},
  useSession: () => ({ data: null, status: 'unauthenticated' }),
  SessionProvider: ({ children }) => children,
};
