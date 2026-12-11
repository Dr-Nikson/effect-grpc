import js from "@eslint/js";
import tseslint from "typescript-eslint";
import eslintConfigPrettier from "eslint-config-prettier";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  eslintConfigPrettier,
  {
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: "./packages/*/tsconfig.json",
        ecmaVersion: 2020,
        sourceType: "module",
      },
      globals: {
        console: "readonly",
        process: "readonly",
        Buffer: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        global: "readonly",
        module: "readonly",
        require: "readonly",
        exports: "readonly",
      },
    },
    files: ["packages/*/src/**/*.{ts,tsx}"],
    rules: {
      "no-use-before-define": "off",
      "@typescript-eslint/no-use-before-define": ["error", { functions: false }],
      "@typescript-eslint/explicit-function-return-type": "error",
      "@typescript-eslint/no-explicit-any": "off",
      "no-console": "error",
    },
  },
  {
    files: ["**/*.internal.ts", "**/*.spec.ts", "**/*.test.ts", "**/src/testing/**/*.ts"],
    rules: {
      "@typescript-eslint/explicit-function-return-type": "off",
    },
  },
  {
    files: ["packages/effect-grpc/src/**/*.ts"],
    ignores: ["**/*.test.ts", "**/*.test-d.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@effect/opentelemetry",
              message:
                "Import one of its modules, such as @effect/opentelemetry/OtelTracer. The package root loads OpenTelemetry packages that are optional peers, so a consumer without them could not import the library.",
            },
          ],
        },
      ],
    },
  },
  {
    ignores: ["**/src/generated/**"],
  },
  {
    files: ["**/*.test-d.ts"],
    languageOptions: {
      parserOptions: {
        project: "./packages/*/tsconfig.test-d.json",
        ecmaVersion: 2020,
        sourceType: "module",
      }
    }
  },
  {
    files: ["**/*.test.ts", "**/src/testing/**/*.ts"],
    languageOptions: {
      parserOptions: {
        project: "./packages/*/tsconfig.test.json",
        ecmaVersion: 2020,
        sourceType: "module",
      }
    }
  }
);