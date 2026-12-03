import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';

import { routeConfig } from '@/app/router/route-config';
import { initAuth } from '@/features/auth';

import { storeSession } from '../setup/auth-fixtures';
import { mockApi, ok } from '../setup/fake-api';
import { group, SURAHS } from '../setup/group-fixtures';
import {
  historyEntry,
  page,
  parent,
  PEOPLE_BASE,
  SCHOOL_1,
  SCHOOL_2,
  schoolManagerTokens,
  student,
  teacher,
} from '../setup/people-fixtures';
import { renderWithProviders } from '../setup/test-utils';

/*
 * Swagger 0.78 additions to the School Manager's people pages: the groups of
 * a Teacher (`GET /groups/teacher/{id}`), the current group of each student
 * (`groupId` / `groupName`) and each Parent's `childrenCount`.
 */

const BASE = {
  ...PEOPLE_BASE,
  'POST /auth/refresh': ok(schoolManagerTokens()),
  'GET /quran/surahs': SURAHS,
};

function renderApp(path: string) {
  initAuth();
  const router = createMemoryRouter(routeConfig, { initialEntries: [path] });
  renderWithProviders(<RouterProvider router={router} />);
  return router;
}

describe("a teacher's groups", () => {
  it('lists the groups of the active school only: active ones with their students and live session, archived ones on demand', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /teachers/teacher-1': ok(teacher({ groupsCount: 2 })),
      'GET /groups/teacher/teacher-1': page([
        group({ studentsCount: 12, sessionState: 'OPEN' }),
        group({ id: 'group-2', name: 'Al Noor Circle', studentsCount: 3, startingSurah: 1 }),
        group({ id: 'group-5', schoolId: 'school-2', name: 'Al Huda Circle' }),
        group({ id: 'group-3', name: 'Old Circle', status: 'ARCHIVED', studentsCount: 0 }),
      ]),
    });
    renderApp('/school/teachers/teacher-1');

    const section = await screen.findByRole('region', { name: 'Groups in this school' });
    expect(await within(section).findByRole('link', { name: 'Al Fajr Circle' })).toHaveAttribute(
      'href',
      '/school/groups/group-1',
    );
    expect(within(section).getByRole('link', { name: 'Al Noor Circle' })).toBeInTheDocument();
    // Another school's group is never shown, even though the API returned it.
    expect(within(section).queryByText('Al Huda Circle')).not.toBeInTheDocument();
    expect(
      within(section).getByText('2 active groups · 15 students · 1 in session now'),
    ).toBeInTheDocument();
    expect(within(section).getAllByText('In session now')).toHaveLength(1);
    expect(within(section).getByText(/12 students/)).toBeInTheDocument();
    expect(api.callsTo('GET /groups/teacher/teacher-1')[0]?.params).toEqual({
      page: '1',
      pageSize: '100',
      sort: 'name',
      'filter[status]': 'ACTIVE,ARCHIVED',
    });

    expect(within(section).queryByText('Old Circle')).not.toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: /1 archived group/ }));
    expect(within(section).getByRole('link', { name: 'Old Circle' })).toBeInTheDocument();
    expect(within(section).getByText('Archived')).toBeInTheDocument();
  });

  it('says when the teacher teaches no group here, and warns before removing one who does', async () => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...BASE,
      'GET /teachers/teacher-1': ok(teacher()),
      'GET /teachers/teacher-2': ok(teacher({ id: 'teacher-2', name: 'Mona Adel Fathy' })),
      'GET /groups/teacher/teacher-2': page([group()]),
    });
    const router = renderApp('/school/teachers/teacher-1');

    expect(await screen.findByText('Not teaching any group here')).toBeInTheDocument();

    await router.navigate('/school/teachers/teacher-2');
    await screen.findByRole('link', { name: 'Al Fajr Circle' });
    await user.click(screen.getByRole('button', { name: 'Remove from school' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Remove Mona Adel Fathy from this school?',
    });
    expect(within(dialog).getByText(/still teaches 1 active group here/)).toBeInTheDocument();
  });
});

describe("a student's current group", () => {
  it('is a column of the students list, linking to the group', async () => {
    storeSession();
    mockApi({
      ...BASE,
      'GET /students/schools/school-1': page([
        student({ groupId: 'group-1', groupName: 'Al Fajr Circle' }),
        student({ id: 'student-2', fullName: 'Laila Ahmed Mohamed', nationalId: '30202020123456' }),
      ]),
    });
    renderApp('/school/students');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Group' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(
      within(rows[0] as HTMLElement).getByRole('link', { name: 'Al Fajr Circle' }),
    ).toHaveAttribute('href', '/school/groups/group-1');
    expect(rows[1]).toHaveTextContent('No group');
  });

  it("shows on the student's page, and archiving says the student leaves it", async () => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...BASE,
      'GET /students/student-1': ok(student({ groupId: 'group-1', groupName: 'Al Fajr Circle' })),
      'GET /students/student-1/history': ok([historyEntry()]),
      'GET /parents/parent-1': ok(parent()),
    });
    renderApp('/school/students/student-1');

    const section = await screen.findByRole('region', { name: 'Group' });
    expect(within(section).getByText('Al Fajr Circle')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Open the group' })).toHaveAttribute(
      'href',
      '/school/groups/group-1',
    );

    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Omar Ahmed Mohamed?' });
    expect(
      within(dialog).getByText(/The student also leaves Al Fajr Circle\./),
    ).toBeInTheDocument();
  });

  it('says how a student without a group joins one', async () => {
    storeSession();
    mockApi({
      ...BASE,
      'GET /students/student-1': ok(student()),
      'GET /students/student-1/history': ok([historyEntry()]),
      'GET /parents/parent-1': ok(parent()),
    });
    renderApp('/school/students/student-1');

    const section = await screen.findByRole('region', { name: 'Group' });
    expect(within(section).getByText('No group')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Go to groups' })).toHaveAttribute(
      'href',
      '/school/groups',
    );
  });
});

describe("a parent's children", () => {
  it('are counted in the parents list', async () => {
    storeSession();
    mockApi({
      ...BASE,
      'GET /parents/schools/school-1': page([
        parent({ childrenCount: 2 }),
        parent({ id: 'parent-2', name: 'Samia Hassan Omar', phone: '+201005556660' }),
      ]),
    });
    renderApp('/school/parents');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Children' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('2 children');
    expect(rows[1]).toHaveTextContent('None');
  });

  it("show each child's group on the parent's page", async () => {
    storeSession();
    mockApi({
      ...BASE,
      'GET /parents/parent-1': ok(parent()),
      'GET /students/parents/parent-1': page([
        student({ groupId: 'group-1', groupName: 'Al Fajr Circle' }),
        student({ id: 'student-2', fullName: 'Laila Ahmed Mohamed' }),
      ]),
    });
    renderApp('/school/parents/parent-1');

    const children = await screen.findByRole('region', { name: 'Children in this school' });
    expect(await within(children).findByRole('link', { name: 'Al Fajr Circle' })).toHaveAttribute(
      'href',
      '/school/groups/group-1',
    );
    expect(within(children).getByText(/No group/)).toBeInTheDocument();
    await waitFor(() => expect(within(children).getAllByRole('listitem')).toHaveLength(2));
  });
});
