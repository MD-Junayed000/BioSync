/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // "standalone" copies only the files needed to run the server, so the
  // Docker image contains no source code and no devDependencies. The runner
  // stage in the Dockerfile picks up .next/standalone and .next/static.
  output: "standalone",
};

module.exports = nextConfig;
