import { AppError } from '../../modules/00-shared-kernel/public';
import type { OrganizationService } from '../../modules/13-organization-core/public';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from './bootstrap-main-admin-cli';

export interface OrganizationPrompter {
  isInteractive(): boolean;
  /** The name is not a secret: it is shown as typed. Arabic or English. */
  askOrganizationName(): Promise<string>;
}

export interface OrganizationStepDeps {
  readonly prompter: OrganizationPrompter;
  readonly organizations: Pick<OrganizationService, 'getMainOrganization' | 'ensureMainOrganization'>;
  readonly describeCode?: (code: string) => string | undefined;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * Idempotent "ensure the Main Organization exists" step, shared by `bootstrap:organization` and `bootstrap:main-admin`.
 * If the organization exists it only reports it (no prompt, nothing changed, no event). Otherwise it asks for the name
 * once and creates it. Exit codes: 0 ok (created or already there), 1 failed, 2 needs an interactive terminal.
 */
export async function runOrganizationStep(deps: OrganizationStepDeps): Promise<number> {
  const { prompter, out, err } = deps;
  try {
    const existing = await deps.organizations.getMainOrganization();
    if (existing) {
      out(`Main Organization already exists (${existing.code}). Nothing changed.`);
      return EXIT_OK;
    }
    if (!prompter.isInteractive()) {
      err('The Main Organization does not exist yet; creating it needs an interactive terminal.');
      return EXIT_USAGE;
    }
    const name = await prompter.askOrganizationName();
    const { organization, created } = await deps.organizations.ensureMainOrganization(name);
    out(created ? `Main Organization created. Code: ${organization.code}` : `Main Organization already exists (${organization.code}). Nothing changed.`);
    return EXIT_OK;
  } catch (error) {
    if (error instanceof AppError) {
      const text = deps.describeCode?.(error.code);
      err(`Main Organization was not created. [${error.code}]${text ? ` ${text}` : ''}`);
    } else {
      err(`Main Organization was not created. Unexpected error (${error instanceof Error ? error.name : 'UnknownError'}); check that npm run db:migrate has been run.`);
    }
    return EXIT_FAILED;
  }
}

/** The ISO 3166-1 alpha-2 code of the Egypt record created by `npm run seed:administrative-geography` (Module 41). */
export const EGYPT_ISO2 = 'EG';

/** Parses `npm run bootstrap:organization -- [--yes]`. Anything else is a usage error. */
export function parseOrganizationArgs(argv: readonly string[]): { yes: boolean } | { error: string } {
  const unknown = argv.filter((arg) => arg !== '--yes');
  if (unknown.length > 0) return { error: `Unknown argument: ${unknown[0]}. The only option is --yes.` };
  return { yes: argv.includes('--yes') };
}

export interface CountryPrompter {
  isInteractive(): boolean;
  /** Asks a yes/no question; true only for an explicit yes. */
  confirm(question: string): Promise<boolean>;
}

export interface CountryStepDeps {
  readonly prompter: CountryPrompter;
  /** `--yes`: skips ONLY the confirmation prompt. Every safety check below still runs. */
  readonly yes: boolean;
  readonly organizations: Pick<OrganizationService, 'getMainOrganization' | 'assignMainOrganizationCountry'>;
  /** The ACTIVE countries of Module 41 (administrative geography). */
  readonly countries: { listActive(): Promise<readonly { readonly id: string; readonly iso2: string; readonly name: string }[]> };
  readonly describeCode?: (code: string) => string | undefined;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * Assigns Egypt as the country of the Main Organization (immutable in V1). Safe, auditable and repeatable:
 * - the organization must exist; an already assigned country is never changed (same country: reported, nothing changed;
 *   a different one: reported as a conflict and the step stops);
 * - the country is resolved from Module 41 (administrative geography) BY ISO CODE (EG) and its primary key (`id`) is what gets stored: it must
 *   exist and be ACTIVE (only active countries are listed), otherwise nothing is changed;
 * - a confirmation is asked unless `--yes` was given (a non-interactive run without `--yes` is a usage error);
 * - the assignment writes the `OrganizationCountryAssigned` event in the same transaction.
 * Exit codes: 0 ok (assigned or already there), 1 failed or conflict or cancelled, 2 needs an interactive terminal or --yes.
 */
export async function runOrganizationCountryStep(deps: CountryStepDeps): Promise<number> {
  const { prompter, out, err } = deps;
  try {
    const organization = await deps.organizations.getMainOrganization();
    if (!organization) {
      err('The Main Organization does not exist yet; run npm run bootstrap:organization first. Nothing changed.');
      return EXIT_FAILED;
    }

    const countries = await deps.countries.listActive();
    const egypt = countries.find((country) => country.iso2 === EGYPT_ISO2);

    if (organization.countryId !== null) {
      const current = countries.find((country) => country.id === organization.countryId);
      if (!current) {
        err(`The Main Organization (${organization.code}) points to a country that does not exist or is not active in the administrative geography. Resolve this manually (npm run db:migrate converts old country ids); nothing was changed.`);
        return EXIT_FAILED;
      }
      if (egypt && current.id === egypt.id) {
        out(`The Main Organization country is already ${current.iso2} (${current.name}). Nothing changed.`);
        return EXIT_OK;
      }
      err(`CONFLICT: the Main Organization (${organization.code}) already has country ${current.iso2} (${current.name}), which is not ${EGYPT_ISO2}. The country is immutable in V1; nothing was changed.`);
      return EXIT_FAILED;
    }

    if (!egypt) {
      err(`Country ${EGYPT_ISO2} was not found or is not active. Run npm run db:migrate and npm run seed:administrative-geography first. Nothing changed.`);
      return EXIT_FAILED;
    }

    if (!deps.yes) {
      if (!prompter.isInteractive()) {
        err('Assigning the country needs an interactive terminal, or --yes for an approved scripted run. Nothing changed.');
        return EXIT_USAGE;
      }
      const ok = await prompter.confirm(`Assign country ${egypt.iso2} (${egypt.name}) to the Main Organization ${organization.code}? This cannot be changed later.`);
      if (!ok) {
        err('Cancelled. Nothing changed.');
        return EXIT_FAILED;
      }
    }

    // The primary key (UUID) of the administrative country is stored, never the code.
    const { changed } = await deps.organizations.assignMainOrganizationCountry(egypt.id);
    out(changed ? `Main Organization country assigned: ${egypt.iso2} (${egypt.name}).` : `The Main Organization country is already ${egypt.iso2} (${egypt.name}). Nothing changed.`);
    return EXIT_OK;
  } catch (error) {
    if (error instanceof AppError) {
      const text = deps.describeCode?.(error.code);
      err(`The country was not assigned. [${error.code}]${text ? ` ${text}` : ''}`);
    } else {
      err(`The country was not assigned. Unexpected error (${error instanceof Error ? error.name : 'UnknownError'}); check that npm run db:migrate has been run.`);
    }
    return EXIT_FAILED;
  }
}
