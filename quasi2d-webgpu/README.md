# Quasi-2D WebGPU

An interactive quasi-2D hydrodynamics sandbox built with TypeScript and WebGPU. It includes particle and field visualizations, adjustable simulation parameters, and browser-based physics tests.

## Article

[Read the article on arXiv: 1802.07356](https://arxiv.org/abs/1802.07356)

### How this was made:

we gave the following prompt to vibe-cli using Mistral 5 Flash and let it work on the problem, iterating only on minor visual details.

> Hi vibe! I would like you to build an interactive demonstration of a hydrodynamics algorithm in a publication, here https://arxiv.org/pdf/1802.07356.  
> I need you to build it in webgpu, so that I can put it in a website, feel free to use any libraries for the key components, such as the fft.  
> I would like you to be creative in the visualization and make it pretty and informative.  
> Please iterate quickly and constantly.  
> Do not write or read files outside of the current folder (feel free to organize it as you want).  
> Serve the website as you may to test!  
> Use agents as much as needed to distribute the work.

## Run locally

Use Node.js 22 and a WebGPU-capable browser.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite.

## Build and preview

```sh
npm run build
npm run preview
```

## Tests

```sh
npm test
npm run test:physics
```

The physics tests use Playwright Chromium with SwiftShader. If Chromium is not installed, run `npx playwright install chromium` first.
