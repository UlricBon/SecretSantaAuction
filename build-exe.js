const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const outputDirectory = path.join(__dirname, "dist");
const outputFile = process.argv[2]
  ? path.resolve(__dirname, process.argv[2])
  : path.join(outputDirectory, "SecretSantaAuction.exe");
fs.mkdirSync(path.dirname(outputFile), { recursive: true });

const build = spawnSync(
  process.execPath,
  [
    require.resolve("@yao-pkg/pkg/lib-es5/bin.js"),
    ".",
    "--targets",
    "node22-win-x64",
    "--output",
    outputFile,
  ],
  { cwd: __dirname, stdio: "inherit" },
);
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status || 1);

// pkg creates console-subsystem executables. Switch this packaged server to
// the Windows GUI subsystem so double-clicking it does not open a command window.
const executable = fs.readFileSync(outputFile);
const peOffset = executable.readUInt32LE(0x3c);
if (executable.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0") {
  throw new Error("The generated file is not a valid Windows executable.");
}
const optionalHeader = peOffset + 4 + 20;
const optionalHeaderMagic = executable.readUInt16LE(optionalHeader);
if (![0x10b, 0x20b].includes(optionalHeaderMagic)) {
  throw new Error("The generated Windows executable has an unknown PE format.");
}
const subsystemOffset = optionalHeader + 68;
const subsystem = executable.readUInt16LE(subsystemOffset);
if (subsystem !== 3) {
  throw new Error(`Expected a console executable, found PE subsystem ${subsystem}.`);
}
executable.writeUInt16LE(2, subsystemOffset);
fs.writeFileSync(outputFile, executable);
console.log(`Built GUI executable: ${outputFile}`);
