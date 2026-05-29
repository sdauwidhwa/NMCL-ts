import os from "node:os";

type Rule = {
  readonly action?: "allow" | "disallow";
  readonly features?: Record<string, boolean>;
  readonly os?: {
    readonly name?: string;
    readonly version?: string;
    readonly arch?: string;
  };
};

type RuleValue<T> =
  | T
  | {
      readonly rules?: readonly Rule[];
      readonly value: T;
    };

type ManifestWithRules = Record<string, any> & {
  readonly libraries?: Array<Record<string, any> & { readonly rules?: readonly Rule[] }>;
  readonly arguments?: {
    readonly game?: Array<RuleValue<string | readonly string[]>>;
    readonly jvm?: Array<RuleValue<string | readonly string[]>>;
  };
};

type ManifestEnvironment = {
  readonly os?: {
    readonly name?: string | null;
    readonly version?: string;
    readonly arch?: string;
  };
  readonly features?: Record<string, boolean>;
};

export function evaluateManifest<TManifest extends ManifestWithRules>(
  manifest: TManifest,
  env: ManifestEnvironment = {},
): TManifest {
  const resolvedEnv = {
    os: {
      name: env.os?.name ?? platformName(),
      version: env.os?.version ?? os.release(),
      arch: env.os?.arch ?? os.arch(),
    },
    features: env.features ?? {},
  };

  const evaluateSingleRule = (rule: Rule): boolean => {
    if (rule.features) {
      for (const [feature, required] of Object.entries(rule.features)) {
        const hasFeature = Boolean(resolvedEnv.features[feature]);
        if (hasFeature !== Boolean(required)) {
          return false;
        }
      }
    }

    if (rule.os) {
      if (rule.os.name && resolvedEnv.os.name !== rule.os.name) {
        return false;
      }
      if (rule.os.version && !new RegExp(rule.os.version).test(resolvedEnv.os.version)) {
        return false;
      }
      if (rule.os.arch && !new RegExp(rule.os.arch).test(resolvedEnv.os.arch)) {
        return false;
      }
    }

    return true;
  };

  const evaluateRules = (rules: readonly Rule[] | undefined): boolean => {
    if (!rules || rules.length === 0) {
      return true;
    }

    const hasAllowRules = rules.some((rule) => rule.action === "allow");
    const hasMatchingDisallow = rules.some(
      (rule) => rule.action === "disallow" && evaluateSingleRule(rule),
    );

    if (hasMatchingDisallow) {
      return false;
    }

    if (hasAllowRules) {
      return rules.some((rule) => rule.action === "allow" && evaluateSingleRule(rule));
    }

    return true;
  };

  return {
    ...manifest,
    libraries: manifest.libraries
      ? manifest.libraries.filter((library) => evaluateRules(library.rules))
      : [],
    arguments: {
      ...manifest.arguments,
      game: normalizeArguments(manifest.arguments?.game, evaluateRules),
      jvm: normalizeArguments(manifest.arguments?.jvm, evaluateRules),
    },
  };
}

function normalizeArguments(
  args: Array<RuleValue<string | readonly string[]>> | undefined,
  evaluateRules: (rules: readonly Rule[] | undefined) => boolean,
): Array<string | readonly string[]> {
  if (!args) {
    return [];
  }

  return args.flatMap((arg) => {
    if (typeof arg === "string" || Array.isArray(arg)) {
      return [arg];
    }
    return isRuleValueObject(arg) && evaluateRules(arg.rules) ? [arg.value] : [];
  });
}

function isRuleValueObject(
  value: RuleValue<string | readonly string[]>,
): value is { readonly rules?: readonly Rule[]; readonly value: string | readonly string[] } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function platformName(): string | null {
  switch (os.platform()) {
    case "win32":
      return "windows";
    case "darwin":
      return "osx";
    case "linux":
      return "linux";
    default:
      return null;
  }
}
