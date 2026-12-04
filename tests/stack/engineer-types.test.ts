import { describe, it, expect } from 'vitest'
import { detectStack } from '../../src/stack/detect'
import { kindOfWork } from '../../src/stack/kind-of-work'
import { packageJson, project, type FakeProject } from '../helpers/stack-project'

// The 13 engineer types of the product spec (section 4), each checked against a project shaped like one, or left out with
// a reason. WOR-173: "the engineer types listed in spec section 4 are checked against fixtures, or explicitly left out".

function kindOf(fixture: FakeProject): string | null {
  return kindOfWork(detectStack(project(fixture)))
}

describe('the engineer types of the spec', () => {
  describe('covered', () => {
    const REACT_APP = {
      'package.json': packageJson(['react', 'react-dom'], ['vite', 'typescript']),
      'tsconfig.json': '{}',
    }
    const EXPRESS_API = { 'package.json': packageJson(['express'], ['typescript']), 'tsconfig.json': '{}' }
    const DJANGO_SERVICE = { 'requirements.txt': 'Django==5.0\npsycopg[binary]\n', Dockerfile: '' }
    const NEXT_APP = { 'package.json': packageJson(['next', 'react']), 'tsconfig.json': '{}' }
    const REACT_WITH_SERVER = { 'package.json': packageJson(['react', 'express']) }
    const EXPO_APP = { 'package.json': packageJson(['expo', 'react', 'react-native']), 'tsconfig.json': '{}' }
    const AIRFLOW = { 'requirements.txt': 'apache-airflow==2.9\npandas\n' }
    const ANALYSIS = { 'requirements.txt': 'pandas\nscikit-learn\njupyterlab\n' }
    const TRAINING = { 'pyproject.toml': '[project]\ndependencies = ["torch>=2.2", "numpy"]' }
    const PLAYWRIGHT = { 'package.json': packageJson([], ['@playwright/test']) }
    const SELENIUM = { 'requirements.txt': 'selenium==4.20\npytest\n' }

    it.each([
      ['Frontend: a React and Vite single-page app', { files: REACT_APP }, 'Frontend'],
      ['Backend: an Express API in TypeScript', { files: EXPRESS_API }, 'Backend'],
      ['Backend: a Django service', { files: DJANGO_SERVICE }, 'Backend'],
      ['Full-stack: a Next.js app', { files: NEXT_APP }, 'Full-stack'],
      [
        'Full-stack: a React front end with an Express server in one project',
        { files: REACT_WITH_SERVER },
        'Full-stack',
      ],
      ['Mobile: an Expo React Native app', { files: EXPO_APP }, 'Mobile'],
      [
        'DevOps and SRE: a Dockerfile and CI workflows, no application',
        { files: { Dockerfile: '', Makefile: '' }, paths: ['.github/workflows'] },
        'DevOps',
      ],
      [
        'Infrastructure and cloud: a Terraform repository',
        { files: { 'main.tf': '', 'variables.tf': '' }, paths: ['.github/workflows'] },
        'Infrastructure',
      ],
      ['Data engineering: a dbt project', { files: { 'dbt_project.yml': 'name: shop' } }, 'Data engineering'],
      ['Data engineering: an Airflow project', { files: AIRFLOW }, 'Data engineering'],
      ['Data science and ML: pandas, scikit-learn and Jupyter', { files: ANALYSIS }, 'Data science'],
      ['Data science and ML: a PyTorch project', { files: TRAINING }, 'Data science'],
      [
        'Embedded and systems: a PlatformIO project',
        { files: { 'platformio.ini': '[env:uno]\nplatform = atmelavr' } },
        'Embedded',
      ],
      ['Games: a Godot project', { files: { 'project.godot': 'config_version=5' } }, 'Game development'],
      ['Games: a Unity project', { files: {}, paths: ['ProjectSettings', 'Assets'] }, 'Game development'],
      ['Games: an Unreal project', { files: { 'Shooter.uproject': '{}' } }, 'Game development'],
      ['QA and test automation: a Playwright-only repository', { files: PLAYWRIGHT }, 'Test automation'],
      ['QA and test automation: a Selenium repository', { files: SELENIUM }, 'Test automation'],
    ])('%s', (_name, fixture, kind) => {
      expect(kindOf(fixture)).toBe(kind)
    })
  })

  describe('left out', () => {
    // A security project has no marker in its files: the scanners are commands, and a repository that holds a policy or
    // a scanner's rules is, to its files, a Python or a YAML repository
    it('Security: a repository of a scanner and its rules has no kind', () => {
      expect(kindOf({ files: { 'requirements.txt': 'bandit\nsemgrep\n', 'rules.yml': 'rules: []' } })).toBeNull()
    })

    // Migrations and `.sql` files sit in most backends, so they say nothing of the project's kind
    it('Database administration: a repository of migrations and SQL files has no kind', () => {
      expect(kindOf({ files: { 'schema.sql': '', 'backup.sh': '' }, paths: ['migrations'] })).toBeNull()
    })
  })

  describe('beyond the spec list', () => {
    it.each([
      ['CLI: a Commander tool', { 'package.json': packageJson(['commander']), 'tsconfig.json': '{}' }, 'CLI'],
      ['CLI: a Click tool', { 'pyproject.toml': '[project]\ndependencies = ["click>=8"]' }, 'CLI'],
      ['Desktop: an Electron app', { 'package.json': packageJson(['electron']) }, 'Desktop'],
    ])('%s', (_name, files, kind) => {
      expect(kindOf({ files })).toBe(kind)
    })
  })
})
