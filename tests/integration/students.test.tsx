import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';

import { routeConfig } from '@/app/router/route-config';
import { initAuth } from '@/features/auth';
import type { StudentStatus } from '@/features/students/types/student.types';
import { changeLanguage } from '@/lib/i18n';
import { useThemeStore } from '@/stores/theme.store';

import { entity, storeSession, tokens } from '../setup/auth-fixtures';
import { apiError, created, mockApi, ok, type FakeRequest } from '../setup/fake-api';
import {
  historyEntry,
  page,
  parent,
  PEOPLE_BASE,
  SCHOOL_1,
  SCHOOL_2,
  schoolManagerTokens,
  student,
} from '../setup/people-fixtures';
import { renderWithProviders } from '../setup/test-utils';

/*
 * School Manager, phase 2: students of the ACTIVE school (Swagger tag
 * "Students"), registered under ONE Parent of that school.
 */

type User = ReturnType<typeof userEvent.setup>;

const AHMED = parent();
const SAMIA = parent({
  id: 'parent-2',
  userId: 'user-12',
  name: 'Samia Hassan Omar',
  phone: '+201009876543',
});
const OMAR = student();
const LAILA = student({
  id: 'student-2',
  fullName: 'Laila Ahmed Mohamed',
  nationalId: '30202020123456',
  joinDate: '2026-11-02',
  status: 'INACTIVE',
  address: { ...OMAR.address, villageName: null },
});

function renderApp(path: string) {
  initAuth();
  const router = createMemoryRouter(routeConfig, { initialEntries: [path] });
  renderWithProviders(<RouterProvider router={router} />);
  return router;
}

const listCalls = (calls: FakeRequest[]) =>
  calls.filter((call) => call.path === '/students/schools/school-1');

async function choose(user: User, label: string | RegExp, option: string | RegExp) {
  await user.click(await screen.findByLabelText(label));
  await user.click(await screen.findByRole('option', { name: option }));
}

/** The answers a student's page needs: the student, its history and its Parent. */
function studentPage(status: StudentStatus = 'ACTIVE') {
  return {
    ...PEOPLE_BASE,
    'POST /auth/refresh': ok(schoolManagerTokens()),
    'GET /students/student-1': ok(student({ status })),
    'GET /students/student-1/history': ok([historyEntry()]),
    'GET /parents/parent-1': ok(AHMED),
  };
}

describe('students list', () => {
  it('lists the students of the active school in every status, filtered and sorted by the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /students/schools/school-1': (request) => {
        const query = request.params as Record<string, string>;
        return query['filter[status]'] === 'INACTIVE' ? page([LAILA]) : page([OMAR, LAILA]);
      },
    });
    const router = renderApp('/school/students');

    const table = await screen.findByRole('table', { name: 'Students of the school' });
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual([
      'Omar Ahmed Mohamed30001010123456ActiveNo groupOct 18, 2026Barmasha',
      'Laila Ahmed Mohamed30202020123456InactiveNo groupNov 2, 2026Not entered',
    ]);
    expect(screen.getByText('2 students')).toBeInTheDocument();
    expect(listCalls(api.calls)[0]?.params).toEqual({
      page: '1',
      pageSize: '20',
      sort: '-createdAt',
    });

    await choose(user, 'Status', 'Inactive');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(listCalls(api.calls).at(-1)?.params).toEqual({
        page: '1',
        pageSize: '20',
        sort: '-createdAt',
        'filter[status]': 'INACTIVE',
      }),
    );
    expect(await screen.findByText('1 matching student')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?status=INACTIVE');

    await choose(user, 'Sort by', 'Name (A to Z)');
    await waitFor(() =>
      expect(listCalls(api.calls).at(-1)?.params).toMatchObject({ sort: 'fullName' }),
    );
    // The API has no search on students, so none is offered.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('tells "no students yet" from "no match"', async () => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /students/schools/school-1': page([]),
    });
    renderApp('/school/students?status=ARCHIVED');

    expect(await screen.findByText('No students match')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
    expect(await screen.findByText('No students yet')).toBeInTheDocument();
  });
});

describe('student registration', () => {
  it('registers a student under a parent of this school: the name carries the parent names, the ID is converted, the date is left to the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([AHMED, SAMIA]),
      'POST /students': (request) =>
        created(
          student({ id: 'student-9', fullName: (request.body as { fullName: string }).fullName }),
        ),
      'GET /students/student-9/history': ok([]),
      'GET /parents/parent-1': ok(AHMED),
    });
    const router = renderApp('/school/students/new');

    // Only this school's Parents are offered (GET /parents/schools/school-1, every page).
    await user.click(await screen.findByLabelText('Parent'));
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    await user.click(screen.getByRole('option', { name: /Ahmed Mohamed Ali/ }));
    expect(api.callsTo('GET /parents/schools/school-1')[0]?.params).toMatchObject({
      page: '1',
      pageSize: '100',
    });

    // The student's address is the Parent's.
    expect(await screen.findByText('Qalyubia › Qalyub')).toBeInTheDocument();
    expect(screen.getByText('Barmasha')).toBeInTheDocument();

    await user.type(screen.getByLabelText("Student's first name"), 'Omar');
    await user.type(screen.getByLabelText(/More names/), 'Ali');
    expect(screen.getByText('Omar Ahmed Mohamed Ali')).toBeInTheDocument();
    await user.type(screen.getByLabelText('National ID'), '٣٠٠٠١٠١٠١٢٣٤٥٦');
    await user.click(screen.getByRole('button', { name: 'Register student' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/school/students/student-9'));
    expect(api.callsTo('POST /students')).toHaveLength(1);
    expect(api.callsTo('POST /students')[0]?.body).toEqual({
      schoolId: 'school-1',
      parentId: 'parent-1',
      fullName: 'Omar Ahmed Mohamed Ali',
      nationalId: '30001010123456',
      joinDate: null,
    });
  });

  it('preselects the parent from their page, and sends a chosen join date', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([AHMED, SAMIA]),
      'POST /students': created(student({ id: 'student-9', parentId: 'parent-2' })),
      'GET /students/student-9/history': ok([]),
      'GET /parents/parent-2': ok(SAMIA),
    });
    renderApp('/school/students/new?parent=parent-2');

    // The Parent's first and second names become parts 2 and 3, shown and never typed.
    expect(await screen.findByText('Samia Hassan')).toBeInTheDocument();
    await user.type(screen.getByLabelText("Student's first name"), 'Yusuf');
    expect(screen.getByText('Yusuf Samia Hassan')).toBeInTheDocument();
    await user.type(screen.getByLabelText('National ID'), '30101010123456');
    await user.type(screen.getByLabelText(/Join date/), '2026-10-20');
    await user.click(screen.getByRole('button', { name: 'Register student' }));

    await waitFor(() => expect(api.callsTo('POST /students')).toHaveLength(1));
    expect(api.callsTo('POST /students')[0]?.body).toMatchObject({
      parentId: 'parent-2',
      fullName: 'Yusuf Samia Hassan',
      joinDate: '2026-10-20',
    });
  });

  it('ignores a parent in the address that is not a parent of this school', async () => {
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([AHMED]),
    });
    renderApp('/school/students/new?parent=parent-of-another-school');

    await waitFor(() => expect(api.callsTo('GET /parents/schools/school-1')).toHaveLength(1));
    expect(await screen.findByText('Choose the parent first')).toBeInTheDocument();
    expect(screen.getByLabelText('Parent')).toHaveTextContent('Choose a parent');
  });

  it('checks the parent, the first name and the National ID before calling the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([AHMED]),
    });
    renderApp('/school/students/new');

    await user.click(await screen.findByRole('button', { name: 'Register student' }));
    expect(await screen.findByText('Choose the parent.')).toBeInTheDocument();

    await choose(user, 'Parent', /Ahmed Mohamed Ali/);
    await user.type(screen.getByLabelText("Student's first name"), 'Omar Ahmed');
    await user.type(screen.getByLabelText('National ID'), '3000101012345');
    await user.click(screen.getByRole('button', { name: 'Register student' }));

    expect(
      await screen.findByText("Enter one name only; the parent's names follow it."),
    ).toBeInTheDocument();
    expect(screen.getByText('Enter exactly 14 digits.')).toBeInTheDocument();
    expect(api.callsTo('POST /students')).toHaveLength(0);
  });

  it.each([
    [
      409,
      'STUDENT_NATIONAL_ID_CONFLICT',
      'National ID',
      'This National ID is already registered in QSMS.',
    ],
    [
      422,
      'STUDENT_NAME_PARENT_MISMATCH',
      "Student's first name",
      "The second and third names must be the parent's first and second names.",
    ],
    [
      422,
      'STUDENT_PARENT_NOT_LINKED_TO_SCHOOL',
      'Parent',
      'This parent is not linked to your school anymore.',
    ],
  ])('puts %s %s on its field', async (status, code, label, message) => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([AHMED]),
      'POST /students': apiError(status, code),
    });
    renderApp('/school/students/new');

    await choose(user, 'Parent', /Ahmed Mohamed Ali/);
    await user.type(screen.getByLabelText("Student's first name"), 'Omar');
    await user.type(screen.getByLabelText('National ID'), '30001010123456');
    await user.click(screen.getByRole('button', { name: 'Register student' }));

    await waitFor(() =>
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
        expect.stringContaining(message),
      ),
    );
    expect(api.callsTo('POST /students')).toHaveLength(1);
  });

  it('points to registering a parent first when the school has none', async () => {
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([]),
    });
    renderApp('/school/students/new');

    expect(
      await screen.findByText('No parent is linked to this school yet. Register the parent first.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Register a parent' })).toHaveAttribute(
      'href',
      '/school/parents/new',
    );
  });
});

describe('student details', () => {
  it("shows the student, the parent's address, the parent and the history, with the actions of an ACTIVE student", async () => {
    storeSession();
    mockApi({
      ...studentPage(),
      'GET /students/student-1/history': ok([
        historyEntry(),
        historyEntry({
          id: 'history-2',
          action: 'DETAILS_UPDATED',
          occurredAt: '2026-10-20T08:00:00.000Z',
          previousStatus: null,
          newStatus: null,
          previousFullName: 'Omer Ahmed Mohamed',
          newFullName: 'Omar Ahmed Mohamed',
          previousJoinDate: null,
          newJoinDate: null,
          reason: null,
        }),
      ]),
    });
    renderApp('/school/students/student-1');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Omar Ahmed Mohamed' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('30001010123456').length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' }).format(
          new Date(Date.UTC(2026, 9, 18)),
        ),
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText('Qalyubia › Qalyub')).toBeInTheDocument();

    const parentSection = screen.getByRole('region', { name: 'Parent' });
    expect(
      await within(parentSection).findByRole('link', { name: /Ahmed Mohamed Ali/ }),
    ).toHaveAttribute('href', '/school/parents/parent-1');

    const history = screen.getByRole('region', { name: 'History' });
    const entries = await within(history).findAllByRole('listitem');
    expect(entries[0]).toHaveTextContent('Details corrected');
    expect(entries[0]).toHaveTextContent('Omer Ahmed Mohamed');
    expect(entries[1]).toHaveTextContent('Registered');

    for (const name of ['Correct details', 'Deactivate', 'Archive']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
  });

  it('offers reactivation and archiving for an INACTIVE student, and nothing for an ARCHIVED one', async () => {
    storeSession();
    mockApi(studentPage('INACTIVE'));
    renderApp('/school/students/student-1');

    expect(await screen.findByText('This student is inactive.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('is read-only once ARCHIVED', async () => {
    storeSession();
    mockApi(studentPage('ARCHIVED'));
    renderApp('/school/students/student-1');

    expect(
      await screen.findByText(/This student is archived. Archiving is final/),
    ).toBeInTheDocument();
    for (const name of ['Correct details', 'Deactivate', 'Reactivate', 'Archive']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('corrects the name and join date, sending only what changed', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...studentPage(),
      'PATCH /students/student-1': (request) => ok(student(request.body as object)),
    });
    renderApp('/school/students/student-1');
    await screen.findByRole('heading', { level: 1, name: 'Omar Ahmed Mohamed' });

    await user.click(screen.getByRole('button', { name: 'Correct details' }));
    const dialog = await screen.findByRole('dialog', { name: "Correct the student's details" });
    const own = within(dialog).getByLabelText("Student's first name");
    expect(own).toHaveValue('Omar');
    expect(within(dialog).getByText('Ahmed Mohamed')).toBeInTheDocument();
    await user.clear(own);
    await user.type(own, 'Amr');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Amr Ahmed Mohamed' }),
    ).toBeInTheDocument();
    expect(api.callsTo('PATCH /students/student-1')[0]?.body).toEqual({
      fullName: 'Amr Ahmed Mohamed',
    });

    await user.click(screen.getByRole('button', { name: 'Correct details' }));
    const again = await screen.findByRole('dialog');
    const date = within(again).getByLabelText(/Join date/);
    await user.clear(date);
    await user.type(date, '2026-10-20');
    await user.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.callsTo('PATCH /students/student-1')).toHaveLength(2));
    expect(api.callsTo('PATCH /students/student-1')[1]?.body).toEqual({ joinDate: '2026-10-20' });
  });

  it('deactivates with a reason, then shows the new status and its actions', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...studentPage(),
      'POST /students/student-1/deactivate': ok(student({ status: 'INACTIVE' })),
    });
    renderApp('/school/students/student-1');
    await screen.findByRole('heading', { level: 1, name: 'Omar Ahmed Mohamed' });

    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Omar Ahmed Mohamed?' });
    await user.type(within(dialog).getByLabelText(/Reason/), 'Moved away for the summer');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    expect(await screen.findByText('This student is inactive.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(api.callsTo('POST /students/student-1/deactivate')[0]?.body).toEqual({
      reason: 'Moved away for the summer',
    });
  });

  it('archives only after saying it is final; an empty reason is sent as none', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...studentPage(),
      'POST /students/student-1/archive': ok(student({ status: 'ARCHIVED' })),
    });
    renderApp('/school/students/student-1');
    await screen.findByRole('heading', { level: 1, name: 'Omar Ahmed Mohamed' });

    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Omar Ahmed Mohamed?' });
    expect(within(dialog).getByText(/Archiving is final/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText(/This student is archived/)).toBeInTheDocument();
    expect(api.callsTo('POST /students/student-1/archive')[0]?.body).toEqual({ reason: null });
  });

  it('explains a refused transition and reloads the student', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...studentPage(),
      'POST /students/student-1/deactivate': apiError(422, 'STUDENT_INVALID_STATUS_TRANSITION'),
    });
    renderApp('/school/students/student-1');
    await screen.findByRole('heading', { level: 1, name: 'Omar Ahmed Mohamed' });

    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

    expect(
      await within(dialog).findByText(
        "This is not possible in the student's current status. The page now shows it.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.callsTo('GET /students/student-1')).toHaveLength(2));
  });

  it.each([
    ['a student of another school', ok(student({ schoolId: 'school-2' }))],
    ['403 ACCESS_DENIED', apiError(403, 'ACCESS_DENIED')],
    ['404 STUDENT_NOT_FOUND', apiError(404, 'STUDENT_NOT_FOUND')],
  ])('shows nothing of %s', async (_case, answer) => {
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /students/student-1': answer,
    });
    renderApp('/school/students/student-1');

    expect(
      await screen.findByRole('heading', { name: 'This student is not available' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Omar Ahmed Mohamed')).not.toBeInTheDocument();
  });
});

describe('people of the school: access, isolation, language and theme', () => {
  it.each(['/school/students', '/school/parents/new', '/school/teachers'])(
    'keeps another active role out of %s',
    async (path) => {
      const org = entity('ORGANIZATION', 'org-1', null, 'Al Furqan Foundation');
      const session = {
        roles: ['ORGANIZATION_MANAGER'],
        activeRole: 'ORGANIZATION_MANAGER',
        entityKind: 'ORGANIZATION' as const,
        availableEntities: [org],
        activeEntity: org,
      };
      storeSession(session);
      const api = mockApi({ ...PEOPLE_BASE, 'POST /auth/refresh': ok(tokens(session)) });
      renderApp(path);

      expect(
        await screen.findByRole('heading', { name: 'This area belongs to another role' }),
      ).toBeInTheDocument();
      expect(api.calls.some((call) => /^\/(students|parents|teachers)/.test(call.path))).toBe(
        false,
      );
    },
  );

  it('switching school reloads the lists for the new school and never shows the previous one', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /students/schools/school-1': page([OMAR]),
      'GET /students/schools/school-2': page([
        student({ id: 'student-7', schoolId: 'school-2', fullName: 'Hoda Samia Hassan' }),
      ]),
      'GET /schools/school-2/dashboard': apiError(500, 'INTERNAL_ERROR'),
      'POST /auth/switch-entity': ok({
        roles: ['SCHOOL_MANAGER'],
        activeRole: 'SCHOOL_MANAGER',
        schoolId: 'school-2',
        entityKind: 'SCHOOL',
        activeEntity: SCHOOL_2,
        availableEntities: [SCHOOL_1, SCHOOL_2],
        autoSelected: false,
        selectionRequired: false,
      }),
    });
    const router = renderApp('/school/students');
    expect(await screen.findByRole('link', { name: 'Omar Ahmed Mohamed' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Change role or workspace/ }));
    const switcher = await screen.findByRole('dialog', { name: 'Role and workspace' });
    await user.click(within(switcher).getByRole('button', { name: /Al Huda School/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/school'));

    await router.navigate('/school/students');
    expect(await screen.findByRole('link', { name: 'Hoda Samia Hassan' })).toBeInTheDocument();
    expect(screen.queryByText('Omar Ahmed Mohamed')).not.toBeInTheDocument();
    expect(api.callsTo('GET /students/schools/school-2').length).toBeGreaterThan(0);
  });

  it('reads in Arabic, right to left, in the dark theme', async () => {
    await changeLanguage('ar');
    useThemeStore.getState().setPreference('dark');
    try {
      storeSession();
      mockApi({
        ...PEOPLE_BASE,
        'POST /auth/refresh': ok(schoolManagerTokens()),
        'GET /students/schools/school-1': page([OMAR]),
      });
      renderApp('/school/students');

      expect(await screen.findByRole('heading', { level: 1, name: 'الطلاب' })).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute('dir', 'rtl');
      expect(document.documentElement).toHaveClass('dark');
      expect(await screen.findByText('نشط')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'الطلاب' })).toHaveAttribute('aria-current', 'page');
    } finally {
      useThemeStore.getState().setPreference('system');
    }
  });
});
