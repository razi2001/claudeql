#!/usr/bin/env node
// One command, two uses. connect, disconnect, exclude and include are for a team's server; the rest is the local version: no account, nothing leaves the
// computer until a team is added. This file only looks at the version of Node, in words an old Node can read, then hands over.
import { NAME } from './names.mjs';

var what = process.argv[2];
var team = ['connect', 'disconnect', 'exclude', 'include'].indexOf(what) >= 0;
var v = process.versions.node.split('.').map(Number);
var least = team ? [18, 17] : [22, 13]; // the local version keeps its data in SQLite, which is part of Node from 22.13 on
if (v[0] < least[0] || (v[0] === least[0] && v[1] < least[1])) {
  console.error(
    NAME +
      ' needs Node ' +
      least.join('.') +
      ' or later, and this is ' +
      process.versions.node +
      '. Get it from https://nodejs.org, then run this again.',
  );
  process.exitCode = 1;
} else {
  // node:sqlite says on every start that it is experimental: that helps nobody here.
  var warn = process.emitWarning;
  process.emitWarning = function (w) {
    if (!/SQLite is an experimental/.test(String((w && w.message) || w))) warn.apply(process, arguments);
  };
  (team
    ? import('../plugin/scripts/connect.mjs').then(function (m) {
        return m[what](process.argv.slice(3));
      })
    : import('./main.mjs').then(function (m) {
        return m.main(process.argv.slice(2));
      })
  ).catch(function (e) {
    console.error(process.env.DEBUG ? e : NAME + ' could not start: ' + e.message);
    process.exit(1);
  });
}
