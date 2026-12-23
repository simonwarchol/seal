import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginBabel } from '@rsbuild/plugin-babel';
import { rspack } from '@rspack/core';

const ReactCompilerConfig = {
  target: '18',
};

// Get version information from environment variables
const gitHash = process.env.REACT_APP_GIT_HASH || 'dev';
const buildDate = process.env.REACT_APP_BUILD_DATE || new Date().toLocaleString('en-US', { 
  timeZone: 'America/New_York',
  month: '2-digit',
  day: '2-digit', 
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
}).replace(',', '');

export default defineConfig({
  environments: {
    widget: {
      mode: 'production',
      output: {
        distPath: {
          root: 'seal_widget/static',
          js: '',
          css: '',
        },
        filenameHash: false,
        minify: false,
        dataUriLimit: 100 * 1024,
        legalComments: 'none',
        filename: {
          js: '[name].js',
          css: '[name].css',
        },
        sourceMap: false,
      },
      performance: {
        chunkSplit: {
          strategy: 'all-in-one',
        },
      },
      tools: {
        htmlPlugin: false,
        rspack: (config) => {
          config.experiments.outputModule = true;
          config.module.parser.javascript.dynamicImportMode = 'eager';
          config.optimization.minimizer = [];
          config.output.library = {
            type: 'module',
          };
          return config;
        },
      },
      source: {
        entry: {
          index: './src/widget.jsx',
        },
        define: {
          'process.env.REACT_APP_GIT_HASH': JSON.stringify(gitHash),
          'process.env.REACT_APP_BUILD_DATE': JSON.stringify(buildDate),
        },
      },
    },
  
    web: {
      html: {
        title: 'SEAL',
        appIcon: {
          name: 'SEAL',
          icons: [
            { src: './src/public/icon-192.png', size: 192 },
            { src: './src/public/icon-512.png', size: 512 },
          ],
        },
        favicon: './src/public/favicon.ico',
      },
      output: {
        distPath: {
          root: 'build/dist/',
        },
      },
      source: {
        define: {
          'process.env.REACT_APP_GIT_HASH': JSON.stringify(gitHash),
          'process.env.REACT_APP_BUILD_DATE': JSON.stringify(buildDate),
        },
      },
    },
  },
  plugins: [
    pluginReact(),
    pluginBabel({
      include: /\.(?:jsx|tsx)$/,
      babelLoaderOptions(opts) {
        opts.plugins?.unshift([
          'babel-plugin-react-compiler',
          ReactCompilerConfig,
        ]);
      },
    }),
  ],
});