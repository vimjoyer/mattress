default:
    @just --list

install:
    pnpm install

dev: install
    pnpm dev

check:
    pnpm check

build: install
    pnpm build

preview: build
    pnpm preview
