"""Offline regression checks for the command-line generators."""

import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import pipeline_generator as pipeline
import terraform_scaffolder as terraform


class Generators(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="devops test ")
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name)

    def cli(self, script, *args, expected=0):
        output = self.project / "result.json"
        argv = [script.__file__, *map(str, args), "--json", "--verbose", "-o", str(output)]
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(sys, "argv", argv), redirect_stdout(stdout), redirect_stderr(stderr):
            try:
                script.main()
                code = 0
            except SystemExit as exc:
                code = exc.code
        self.assertEqual(code, expected, stderr.getvalue())
        result = json.loads(stdout.getvalue())
        self.assertEqual(result, json.loads(output.read_text(encoding="utf-8")))
        return result

    def test_pyproject_and_repeated_stages(self):
        (self.project / "pyproject.toml").write_text('[project]\nname = "app"\n')
        for platform in ("github", "circleci"):
            with self.subTest(platform=platform):
                result = self.cli(pipeline, self.project, "--platform", platform,
                                  "--stages=build,build,test,build")
                self.assertEqual(result["stages"], ["build", "test"])
                workflow = Path(result["config_path"]).read_text(encoding="utf-8")
                self.assertEqual(workflow.splitlines().count("  build:"), 1)
                self.assertEqual(workflow.count("pip install ."), 2)
                self.assertNotIn("requirements.txt", workflow)

    def test_requirements_still_take_precedence(self):
        for name in ("pyproject.toml", "requirements.txt"):
            (self.project / name).touch()
        result = self.cli(pipeline, self.project, "--stages=test")
        workflow = Path(result["config_path"]).read_text(encoding="utf-8")
        self.assertIn("pip install -r requirements.txt", workflow)

    @patch.object(terraform.shutil, "which", return_value="fixture")
    @patch.object(terraform.subprocess, "run")
    def test_terraform_check_failures_stop_and_report(self, run, _which):
        args = (self.project, "--module=ecs-service", "--provider=aws")
        commands = ["fmt", "init", "validate"]
        for index, failed in enumerate(commands):
            with self.subTest(check=failed):
                run.reset_mock()
                run.side_effect = [subprocess.CompletedProcess([], 0)] * index + [
                    subprocess.CompletedProcess([], 1, stderr="fixture failure")]
                result = self.cli(terraform, *args, expected=1)
                self.assertEqual(result["status"], "failed")
                self.assertIn("fixture failure", result["checks"][failed])
                self.assertEqual([call.args[0][2] for call in run.call_args_list], commands[:index + 1])
                for skipped in commands[index + 1:]:
                    self.assertEqual(result["checks"][skipped], "skipped")

    @patch.object(terraform.shutil, "which", return_value="fixture")
    @patch.object(terraform.subprocess, "run", return_value=subprocess.CompletedProcess([], 0))
    def test_terraform_repeated_checks_preserve_existing_files(self, run, _which):
        args = (self.project, "--module=ecs-service", "--provider=aws")
        first = self.cli(terraform, *args)
        self.assertEqual(first["checks"]["validate"], "passed")
        self.assertIn("-backend=false", run.call_args_list[1].args[0])
        self.assertNotIn("-check", run.call_args_list[0].args[0])
        self.cli(terraform, *args)
        self.assertIn("-check", run.call_args_list[3].args[0])

    @patch.object(terraform.shutil, "which", return_value=None)
    def test_terraform_missing_binary_and_existing_files(self, _which):
        for module, provider in terraform.MODULE_PROVIDERS.items():
            args = (self.project, "--module", module, "--provider", provider)
            result = self.cli(terraform, *args)
            self.assertFalse(result["checks"]["terraform_available"])
            self.assertEqual(len(result["files_written"]), 4)
            repeated = self.cli(terraform, *args)
            self.assertEqual(repeated["files_skipped"], result["files_written"])


if __name__ == "__main__":
    unittest.main()
