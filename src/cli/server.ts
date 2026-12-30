import { readMode } from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { refuse } from './ctx.ts';

export const serviceHelp =
  'systemctl --user status igor shows it, journalctl --user -u igor its log';

export function refuseOffService(ctx: Ctx): void {
  if (readMode(ctx.env.configDir) === 'server' && !ctx.env.isService) {
    refuse(
      'this machine is a server, where the igor service runs the work: '
        + serviceHelp,
    );
  }
}

type Run = (argv: string[]) => {
  code: number;
  out: string;
};

type Finding = {
  fix: string;
  isOk: boolean;
  isOptional: boolean;
  name: string;
};

function check(name: string, isOk: boolean, fix: string): Finding {
  return {
    fix,
    isOk,
    name,
    isOptional: false,
  };
}

export function serverFindings(run: Run, configDir: string): Finding[] {
  if (readMode(configDir) !== 'server') {
    return [];
  }
  function said(...argv: string[]): string {
    return run(argv).out.trim();
  }
  const linger = 'loginctl show-user "$(id -un)" --property=Linger';
  return [
    check(
      'the igor service is enabled',
      said('systemctl', '--user', 'is-enabled', 'igor') === 'enabled',
      'install Igor again with --server',
    ),
    check(
      'the igor service is running',
      said('systemctl', '--user', 'is-active', 'igor') === 'active',
      `systemctl --user restart igor; ${serviceHelp}`,
    ),
    check(
      'this account lingers, so Igor runs while it is logged out',
      said('sh', '-c', linger) === 'Linger=yes',
      'an admin runs: sudo loginctl enable-linger <this account>',
    ),
  ];
}
