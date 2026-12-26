#!/usr/bin/env python3
"""
Deployment Manager
Generates blue/green or rolling Kubernetes deployment manifests plus an ordered
runbook of kubectl commands, and audits existing manifests. It never talks to a
cluster itself — review the manifests and run the printed commands yourself.

Subcommands:
  deploy    --env --image [--strategy] [--health-check-url] — write manifests + runbook
  rollback  --env (--to-version | --undo)                   — write a rollback runbook
  analyze   --env                                           — audit manifests on disk
"""

import argparse
import json
import re
import sys
from pathlib import Path
from shlex import quote
from typing import Dict
from urllib.parse import urlsplit

DEPLOYMENT_TEMPLATE = """apiVersion: apps/v1
kind: Deployment
metadata:
  name: "{name}"
  namespace: "{env}"
  labels:
    app: "{app}"{slot_label}
spec:
  replicas: {replicas}
  selector:
    matchLabels:
      app: "{app}"{slot_label_indented}
  template:
    metadata:
      labels:
        app: "{app}"{slot_label_indented2}
    spec:
      containers:
        - name: app
          image: "{image}"
          readinessProbe:
            httpGet:
              path: {health_path}
              port: 8080
            initialDelaySeconds: 10
            periodSeconds: 5
          resources:
            requests:
              cpu: "250m"
              memory: "256Mi"
            limits:
              cpu: "500m"
              memory: "512Mi"
"""

SERVICE_TEMPLATE = """apiVersion: v1
kind: Service
metadata:
  name: {app}-svc
  namespace: "{env}"
spec:
  selector:
    app: "{app}"{slot_selector}
  ports:
    - port: 80
      targetPort: 8080
"""


def app_name_from_image(image: str) -> str:
    """ghcr.io/org/my-app:1.2.3 -> my-app"""
    return image.rsplit("/", 1)[-1].split("@", 1)[0].split(":", 1)[0]


def render_deployment(app: str, env: str, image: str, replicas: int,
                      health_path: str, slot: str = "") -> str:
    return DEPLOYMENT_TEMPLATE.format(
        name=f"{app}-{slot}" if slot else app,
        env=env,
        app=app,
        image=image,
        replicas=replicas,
        health_path=json.dumps(health_path),
        slot_label=f"\n    slot: {slot}" if slot else "",
        slot_label_indented=f"\n      slot: {slot}" if slot else "",
        slot_label_indented2=f"\n        slot: {slot}" if slot else "",
    )


def kubernetes_name(value: str) -> str:
    if len(value) > 63 or not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", value):
        raise argparse.ArgumentTypeError(f"Invalid Kubernetes label: {value!r}")
    return value


def cmd_deploy(args) -> Dict:
    app = args.app or app_name_from_image(args.image)
    if not re.fullmatch(r"[a-z](?:[a-z0-9-]{0,55}[a-z0-9])?", app):
        raise ValueError("Supply --app as a lowercase DNS label starting with a letter (max 57 characters)")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/@:-]*", args.image) or args.replicas < 0:
        raise ValueError("Expected a container image and a nonnegative replica count")

    health_path = "/healthz"
    if args.health_check_url:
        url = urlsplit(args.health_check_url)
        if url.scheme not in ("http", "https") or not url.hostname or any(c.isspace() for c in args.health_check_url):
            raise ValueError("Expected an HTTP(S) health check URL")
        health_path = url.path or "/"
        if url.query:
            health_path += "?" + url.query

    out_dir = Path(args.output_dir) / args.env
    out_dir.mkdir(parents=True, exist_ok=True)
    slot = args.slot if args.strategy == "blue-green" else ""
    name = f"{app}-{slot}" if slot else app
    manifest = out_dir / (f"deployment-{slot}.yaml" if slot else "deployment.yaml")
    service = out_dir / "service.yaml"
    # Only replace this generator's own selectors, never a customized Service.
    templates = {
        color: SERVICE_TEMPLATE.format(app=app, env=args.env,
                                       slot_selector=f"\n    slot: {color}" if color else "")
        for color in ("", "blue", "green")
    }
    current = service.read_text(encoding="utf-8") if service.exists() else None
    # Older templates used unquoted YAML scalars for the namespace and app.
    managed = any(current in (text, text.replace('"', '')) for text in templates.values())
    if current is not None and not managed:
        raise ValueError(f"{service} differs from the generated template, choose a separate --output-dir")
    manifest.write_text(
        render_deployment(app, args.env, args.image, args.replicas, health_path, slot),
        encoding="utf-8",
    )
    written = [str(manifest)]
    if current != templates[slot]:
        service.write_text(templates[slot], encoding="utf-8")
        written.append(str(service))

    runbook = [
        f"kubectl apply -f {quote(manifest.as_posix())} || exit 1",
        f"kubectl rollout status deployment/{name} -n {args.env} || exit 1",
    ]
    # Applying the desired selector is the traffic switch. Gate that write on
    # the candidate's own URL, before the shared Service can point at it.
    if slot and args.health_check_url:
        runbook.append(f"curl -fsS --max-time 30 -- {quote(args.health_check_url)} || exit 1")
    runbook.append(f"kubectl apply -f {quote(service.as_posix())} || exit 1")
    if not slot and args.health_check_url:
        runbook.append(
            f"curl -fsS --max-time 30 -- {quote(args.health_check_url)} || "
            f"{{ kubectl rollout undo deployment/{name} -n {args.env} && "
            f"kubectl rollout status deployment/{name} -n {args.env}; exit 1; }}"
        )

    return {
        "status": "success",
        "action": "deploy",
        "env": args.env,
        "app": app,
        "image": args.image,
        "strategy": args.strategy,
        "manifests_written": written,
        "runbook": runbook,
    }


def cmd_rollback(args) -> Dict:
    app = args.app
    if args.undo:
        command = f"kubectl rollout undo deployment/{app} -n {args.env}"
    else:
        if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}", args.to_version):
            raise ValueError("Expected a valid image tag in --to-version")
        image = f"{args.repository or app}:{args.to_version}"
        command = f"kubectl set image deployment/{app} app={quote(image)} -n {args.env}"
    runbook = [
        f"{command} || exit 1",
        f"kubectl rollout status deployment/{app} -n {args.env} || exit 1",
        f"kubectl get pods -n {args.env} -l app={app}",
    ]
    return {
        "status": "success",
        "action": "rollback",
        "env": args.env,
        "app": app,
        "to_version": args.to_version,
        "runbook": runbook,
    }


def cmd_analyze(args) -> Dict:
    env_dir = Path(args.output_dir) / args.env
    deployments = []
    if env_dir.is_dir():
        for manifest in sorted(env_dir.glob("deployment*.yaml")):
            text = manifest.read_text(encoding="utf-8")
            image = re.search(r"image:\s*(\S+)", text)
            replicas = re.search(r"replicas:\s*(\d+)", text)
            slot = re.search(r"slot:\s*(\S+)", text)
            deployments.append({
                "manifest": str(manifest),
                "image": image.group(1).strip("\"'") if image else "unknown",
                "replicas": int(replicas.group(1)) if replicas else 0,
                "slot": slot.group(1) if slot else None,
            })
    return {
        "status": "success" if deployments else "empty",
        "action": "analyze",
        "env": args.env,
        "manifest_dir": str(env_dir),
        "deployments": deployments,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Generate deployment manifests and runbooks (blue/green or rolling)."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    deploy = sub.add_parser("deploy", help="Generate deployment manifests + runbook")
    deploy.add_argument("--env", required=True, type=kubernetes_name, help="Target environment / namespace")
    deploy.add_argument("--image", required=True, help="Container image (repo:tag)")
    deploy.add_argument("--strategy", default="rolling", choices=["blue-green", "rolling"])
    deploy.add_argument("--health-check-url", help="Use the candidate slot URL for blue-green")
    deploy.add_argument("--app", help="App name (default: derived from image)")
    deploy.add_argument("--slot", default="blue", choices=["blue", "green"],
                        help="Slot to deploy into (blue-green only)")
    deploy.add_argument("--replicas", type=int, default=3)
    deploy.add_argument("--output-dir", default="./deploy", help="Manifest output directory")

    rollback = sub.add_parser("rollback", help="Generate a rollback runbook")
    rollback.add_argument("--env", required=True, type=kubernetes_name)
    action = rollback.add_mutually_exclusive_group(required=True)
    action.add_argument("--to-version", help="Pin the specified image tag")
    action.add_argument("--undo", action="store_true", help="Restore the previous ReplicaSet")
    rollback.add_argument("--app", default="app", type=kubernetes_name, help="App / deployment name")
    rollback.add_argument("--repository", help="Image repository without tag (default: app name)")

    analyze = sub.add_parser("analyze", help="Audit deployment manifests on disk")
    analyze.add_argument("--env", required=True, type=kubernetes_name)
    analyze.add_argument("--output-dir", default="./deploy", help="Manifest directory")

    for p in (deploy, rollback, analyze):
        p.add_argument("--verbose", "-v", action="store_true", help="Enable verbose output")
        p.add_argument("--json", action="store_true", help="Output results as JSON")
        p.add_argument("--output", "-o", help="Write JSON results to this file")
    return parser


def main():
    # support the documented `--analyze --env=...` flag form as an alias
    argv = ["analyze" if a == "--analyze" else a for a in sys.argv[1:]]
    parser = build_parser()
    args = parser.parse_args(argv)

    handlers = {"deploy": cmd_deploy, "rollback": cmd_rollback, "analyze": cmd_analyze}
    try:
        results = handlers[args.command](args)
    except ValueError as exc:
        parser.error(str(exc))

    if args.json or args.output:
        output = json.dumps(results, indent=2)
        if args.output:
            Path(args.output).write_text(output, encoding="utf-8")
            print(f"Results written to {args.output}", file=sys.stderr)
        if args.json:
            print(output)
            return

    print(f"{results['action']} ({results['env']}) - status: {results['status']}")
    for manifest in results.get("manifests_written", []):
        print(f"Wrote {manifest}")
    for dep in results.get("deployments", []):
        slot = f" slot={dep['slot']}" if dep["slot"] else ""
        print(f"  - {dep['manifest']}: image={dep['image']} replicas={dep['replicas']}{slot}")
    if results.get("runbook"):
        print("\nRunbook - review, then execute as a single shell script:")
        for step in results["runbook"]:
            print(f"  {step}")


if __name__ == "__main__":
    main()
