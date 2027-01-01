# Jellyfish — AI Short Drama Studio

<p align="center">
  <img src="docs/img/logo.svg" alt="Jellyfish Logo" width="160" />
</p>

<p align="center">
  <a href="https://www.apache.org/licenses/LICENSE-2.0">
    <img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="License" />
  </a>
  <a href="https://img.shields.io/badge/frontend-React%20%2B%20Vite-61DAFB">
    <img src="https://img.shields.io/badge/frontend-React%20%2B%20Vite-61DAFB" alt="Frontend" />
  </a>
  <a href="https://img.shields.io/badge/backend-FastAPI-009688">
    <img src="https://img.shields.io/badge/backend-FastAPI-009688" alt="Backend" />
  </a>
  <a href="https://github.com/Forget-C/Jellyfish/actions/workflows/deploy-site.yml">
    <img src="https://github.com/Forget-C/Jellyfish/actions/workflows/deploy-site.yml/badge.svg" alt="Deploy Site" />
  </a>
  <a href="https://github.com/Forget-C/Jellyfish/actions/workflows/ghcr-images.yml">
    <img src="https://github.com/Forget-C/Jellyfish/actions/workflows/ghcr-images.yml/badge.svg" alt="Build and push images" />
  </a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="docs/README.zh.md">简体中文</a> ·
  <a href="docs/README.ja.md">日本語</a>
</p>

A production workspace for AI short dramas. Divide a chapter into scenes, prepare visual references and generate candidate frames on a storyboard canvas. The interface supports Chinese (default) and English.

[Website](https://stats.jellyfishai.cc/r/en-home) · [Quick start](#quick-start) · [Local development](docs/development/guides/local-development.md) · [❤️ Sponsor](#sponsorship)

## What is Jellyfish?

<p align="center">
  <a href="https://stats.jellyfishai.cc/r/en-demo"><img src="docs/img/canvas-walkthrough.gif" width="960" alt="Storyboard canvas demo showing the shot description and a candidate frame of Lin Xia reading a letter on the platform" /></a>
</p>

Jellyfish helps short-drama creators turn a script into shots. Split a chapter into scenes, choose visual references for each scene, then generate and compare frames on the storyboard. Here, the shot description and references guide the image of Lin Xia reading a letter on the platform.

## Features

1. **Script breakdown.** Split a chapter into scenes and trace each scene back to its source passage.
2. **Shared asset library.** Reuse actors, locations, props and costumes across projects.
3. **Storyboard canvas.** Connect a shot description and reference images to an image model, then generate and compare candidate frames.
4. **Canvas assistant.** Describe a change to a shot in your own words and review the proposed edit before applying it.
5. **Image-to-video chat.** Generate a still and use it as the first frame of a video in the same conversation.
6. **MCP integration.** Read, edit and run a free canvas from an external MCP client and retrieve the results.

## Sponsor

<table>
  <tr>
    <td width="32%" align="center" valign="middle">
      <a href="https://stats.jellyfishai.cc/r/en-apimart">
        <img src="docs/img/apimart.png" alt="APIMart" width="300" />
      </a>
    </td>
    <td valign="middle">
      <strong>Thanks to APIMart for sponsoring this project!</strong> APIMart is a low-cost API platform for AI image and video generation. GPT-Image-2 starts at $0.0085 per image, or 115+ images per dollar. Nano Banana 2 starts at $0.012 per image, or 80+ images per dollar, with fast generation and long-term stability. One async API covers both image and video: submit a task, get an ID, and fetch results via callback. Batch tens of thousands of images without timeouts, and switch models without changing code. Pay as you go, with no monthly fee — <a href="https://stats.jellyfishai.cc/r/en-apimart">sign up through this registration link</a> to get started.
    </td>
  </tr>
</table>

## Core Features

### From chapter to storyboard

Split a chapter into scenes, check the passage for each scene and generate an editable storyboard. On the canvas, connect shot descriptions, references and model cards, then adjust the inputs to generate and compare candidate frames.

<p align="center">
  <a href="site/static/images/screenshots/home/scene-division.webp"><img src="site/static/images/screenshots/home/scene-division.webp" width="32%" alt="Two scenes marked in the chapter text" /></a>
  <a href="site/static/images/screenshots/home/storyboard.webp"><img src="site/static/images/screenshots/home/storyboard.webp" width="32%" alt="Storyboard canvas with shot references for the seaside platform" /></a>
  <a href="site/static/images/docs/canvas/graph.webp"><img src="site/static/images/docs/canvas/graph.webp" width="32%" alt="Text card connected to an image model, with the result on the right" /></a>
</p>

### Refine a shot and generate video

Select a shot card, describe the change you want and review the assistant’s proposal before applying it. Preview a generated frame on the canvas. In chat, the main model handles the conversation. Generate a still with your chosen image model, then use it as the first frame for your video model.

<p align="center">
  <a href="docs/img/canvas-assistant-proposal.webp"><img src="docs/img/previews/canvas-assistant.webp" width="32%" alt="Canvas assistant proposing an edit to the selected shot" /></a>
  <a href="site/static/images/screenshots/home/generation-preview.webp"><img src="site/static/images/screenshots/home/generation-preview.webp" width="32%" alt="Canvas preview of Lin Xia reading the letter under the platform lights" /></a>
  <a href="docs/img/chat-image-to-video.webp"><img src="docs/img/previews/chat-image-to-video.webp" width="32%" alt="A generated still and the video that follows it in the same chat" /></a>
</p>

### Organize projects and visual references

Organize chapters and scenes within a project and open the storyboard from its chapter. Reuse actors, locations, props and costumes from the shared library. For each scene, choose the character, location and prop images to use as visual references.

<p align="center">
  <a href="site/static/images/docs/chapter/chapter.webp"><img src="docs/img/previews/chapter.webp" width="32%" alt="Chapter editor showing the title and script text" /></a>
  <a href="docs/img/previews/assets.webp"><img src="docs/img/previews/assets.webp" width="32%" alt="Cast portraits of Lin Xia, the mountain guide and the radio operator in the asset library" /></a>
  <a href="site/static/images/screenshots/home/object-references.webp"><img src="site/static/images/screenshots/home/object-references.webp" width="32%" alt="Reference cards for Lin Xia, the seaside platform and the envelope" /></a>
</p>

### Connect via Canvas MCP

Read, edit and run a Jellyfish free canvas from an external MCP client and retrieve the results. [Connection guide](site/content/docs/tools/generation-canvas.md#从-mcp-客户端连接画布)

## Quick Start

For a first local run, install Git and start Docker with the Compose plugin. Then run:

```bash
git clone https://github.com/Forget-C/Jellyfish.git
cd Jellyfish
cp deploy/compose/.env.example deploy/compose/.env
docker compose --env-file deploy/compose/.env -f deploy/compose/docker-compose.yml up --build -d
```

Open [Jellyfish](http://localhost:7788), go to **Projects** and [create your first project](https://stats.jellyfishai.cc/r/en-project). [Configure a model](https://stats.jellyfishai.cc/r/en-model) before generating media.

[Deployment guide](site/content/docs/getting-started/docker.md) · [Canvas MCP](site/content/docs/tools/generation-canvas.md#从-mcp-客户端连接画布) · [OpenAPI client](docs/development/guides/openapi.md)

## Sponsorship

### Become a corporate sponsor

Your company can support Jellyfish with funding, compute, model API credits or testing resources. [Email us](mailto:jellyfishai@163.com) to tell us how you’d like to help.

### Individual sponsorship

If Jellyfish has helped you make a short drama, you can [get in touch](mailto:jellyfishai@163.com) to ask how to support ongoing development.

## Contribute or advertise

- **Developers** can contribute to the frontend or backend, improve the storyboard canvas, integrate generative models, or help with tests and documentation. Tell us about a problem you’d like to solve, or share a link to relevant work.
- **Advertisers** with products or services for short-drama creators, film and television teams or AI tool developers are welcome to get in touch. Please introduce your product, describe your audience and tell us what kind of advertising you have in mind.

Email us at [jellyfishai@163.com](mailto:jellyfishai@163.com). To help us respond, please include “Development” or “Advertising” in the subject line.

## Star History

[![Jellyfish stars over time](https://api.star-history.com/svg?repos=Forget-C%2FJellyfish&type=Date)](https://www.star-history.com/?repos=Forget-C%2FJellyfish&type=date)

[Report an issue](https://github.com/Forget-C/Jellyfish/issues) · [Contribute](site/content/docs/community/contributing.md) · [Apache 2.0 license](LICENSE)
