{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: {
        default = pkgs.stdenvNoCC.mkDerivation (finalAttrs: {
          pname = "mattress";
          version = "0.1.0";
          src = pkgs.lib.fileset.toSource {
            root = ./.;
            fileset = pkgs.lib.fileset.unions [
              ./index.html
              ./package.json
              ./pnpm-lock.yaml
              ./public
              ./src
              ./tsconfig.json
              ./vite.config.ts
            ];
          };
          nativeBuildInputs = [
            pkgs.nodejs_22
            pkgs.pnpm
            pkgs.pnpmConfigHook
          ];
          pnpmDeps = pkgs.fetchPnpmDeps {
            inherit (finalAttrs) pname version src;
            fetcherVersion = 5;
            hash = "sha256-8g5lvW+NDZTExRtVEqHWe4H3MFUW3MxvlhUqIJcZTEA=";
          };
          buildPhase = ''
            runHook preBuild
            pnpm build
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            cp -r dist $out
            runHook postInstall
          '';
          meta.license = pkgs.lib.licenses.eupl12;
        });
      });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = pkgs.lib.getExe (
            pkgs.writeShellApplication {
              name = "mattress";
              text = ''
                port="''${PORT:-8080}"
                echo "Mattress runs at http://127.0.0.1:$port"
                exec ${pkgs.lib.getExe pkgs.darkhttpd} ${self.packages.${pkgs.stdenv.hostPlatform.system}.default} --addr 127.0.0.1 --port "$port"
              '';
            }
          );
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_22
            pkgs.pnpm
            pkgs.just
          ];
        };
      });
    };
}
