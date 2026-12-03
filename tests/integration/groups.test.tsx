import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';

import { routeConfig } from '@/app/router/route-config';
import { initAuth } from '@/features/auth';
import { changeLanguage } from '@/lib/i18n';
import { useThemeStore } from '@/stores/theme.store';

import { entity, storeSession, tokens } from '../setup/auth-fixtures';
import { apiError, created, mockApi, noContent, ok, type FakeRequest } from '../setup/fake-api';
import { classSession, group, groupHistory, member, slot, SURAHS } from '../setup/group-fixtures';
import {
  page,
  PEOPLE_BASE,
  SCHOOL_1,
  SCHOOL_2,
  schoolManagerTokens,
  student,
  teacher,
} from '../setup/people-fixtures';
import { renderWithProviders } from '../setup/test-utils';

/*
 * School Manager, phase 3: groups of the ACTIVE school (Swagger tags "Groups",
 * "Group Schedules", "Class Sessions" and "Quran"). Schedules and sessions are
 * only reached inside a group's page.
 */

type User = ReturnType<typeof userEvent.setup>;

const FAJR = group();
const NOOR = group({
  id: 'group-2',
  name: 'Al Noor Circle',
  teacher: null,
  learningMode: 'INDIVIDUAL',
  progression: 'BACKWARD',
  startingSurah: 1,
  studentsCount: 0,
  sessionState: 'OPEN',
});
const KHALED = teacher({ groupsCount: 1 });
const MONA = teacher({
  id: 'teacher-2',
  userId: 'user-22',
  name: 'Mona Adel Fathy',
  phone: '+201005556667',
  groupsCount: 0,
});
const OMAR = member();
const LAILA = member({
  studentId: 'student-2',
  fullName: 'Laila Ahmed Mohamed',
  assignedAt: '2026-09-20T08:00:00.000Z',
});

const BASE = {
  ...PEOPLE_BASE,
  'POST /auth/refresh': ok(schoolManagerTokens()),
  'GET /quran/surahs': SURAHS,
};

/** The answers a group's page needs on its first (students) tab. */
function groupPage(current = FAJR) {
  return {
    ...BASE,
    'GET /groups/group-1': ok(current),
    'GET /groups/group-1/students': page(current.status === 'ACTIVE' ? [OMAR, LAILA] : []),
  };
}

function renderApp(path: string) {
  initAuth();
  const router = createMemoryRouter(routeConfig, { initialEntries: [path] });
  renderWithProviders(<RouterProvider router={router} />);
  return router;
}

async function choose(user: User, scope: HTMLElement, label: string, option: string | RegExp) {
  await user.click(within(scope).getByLabelText(label));
  await user.click(await screen.findByRole('option', { name: option }));
}

async function openTab(user: User, name: string) {
  await user.click(await screen.findByRole('tab', { name }));
}

async function rowAction(user: User, studentName: string, action: string) {
  await user.click(await screen.findByRole('button', { name: `Actions for ${studentName}` }));
  await user.click(await screen.findByRole('menuitem', { name: action }));
}

const listCalls = (calls: FakeRequest[]) =>
  calls.filter(
    (call) =>
      call.path === '/groups/schools/school-1' &&
      (call.params as Record<string, string>).pageSize === '20',
  );

describe('groups list', () => {
  it('lists the groups of the active school with their teacher, students and state, filtered and sorted by the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...BASE,
      'GET /groups/schools/school-1': (request) =>
        (request.params as Record<string, string>)['filter[status]'] === 'ARCHIVED'
          ? page([
              group({ id: 'group-3', name: 'Old Circle', status: 'ARCHIVED', studentsCount: 0 }),
            ])
          : page([FAJR, NOOR]),
    });
    renderApp('/school/groups');

    const table = await screen.findByRole('table', { name: 'Groups of the school' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Al Fajr Circle');
    expect(rows[0]).toHaveTextContent('Whole group');
    expect(await within(rows[0] as HTMLElement).findByText(/النبأ/)).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('Khaled Ahmed Hassan');
    expect(rows[0]).toHaveTextContent('Active');
    expect(rows[0]).toHaveTextContent('No session now');
    expect(rows[1]).toHaveTextContent('No teacher');
    expect(rows[1]).toHaveTextContent('In session now');
    expect(within(table).getByRole('columnheader', { name: 'Session now' })).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Al Fajr Circle' })).toHaveAttribute(
      'href',
      '/school/groups/group-1',
    );
    expect(screen.getByText('2 groups')).toBeInTheDocument();
    expect(listCalls(api.calls)[0]?.params).toEqual({
      page: '1',
      pageSize: '20',
      sort: '-createdAt',
    });

    await choose(user, document.body, 'Status', 'Archived');
    await waitFor(() =>
      expect(listCalls(api.calls).at(-1)?.params).toMatchObject({ 'filter[status]': 'ARCHIVED' }),
    );
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('link', { name: 'Old Circle' })).toBeInTheDocument();
    expect(screen.getByText('1 matching group')).toBeInTheDocument();

    await choose(user, document.body, 'Sort by', 'Name (A to Z)');
    await waitFor(() =>
      expect(listCalls(api.calls).at(-1)?.params).toMatchObject({ sort: 'name' }),
    );
  });

  it('invites to create the first group', async () => {
    storeSession();
    mockApi({ ...BASE, 'GET /groups/schools/school-1': page([]) });
    renderApp('/school/groups');

    expect(await screen.findByText('No groups yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Create a group' })[0]).toHaveAttribute(
      'href',
      '/school/groups/new',
    );
  });
});

describe('group creation', () => {
  it('checks every choice before calling the API, then creates the group in the active school', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...BASE,
      'GET /teachers/schools/school-1': page([KHALED, MONA]),
      'POST /groups': created(group({ id: 'group-9', name: 'Al Asr Circle', studentsCount: 0 })),
      'GET /groups/group-9': ok(group({ id: 'group-9', name: 'Al Asr Circle', studentsCount: 0 })),
      'GET /groups/group-9/students': page([]),
    });
    const router = renderApp('/school/groups/new');

    // Nothing is preselected: the choices are the manager's.
    await user.click(await screen.findByRole('button', { name: 'Create group' }));
    expect(await screen.findByText('Choose the learning mode.')).toBeInTheDocument();
    expect(screen.getByText('Choose the progression.')).toBeInTheDocument();
    expect(screen.getByText('Choose the starting surah.')).toBeInTheDocument();
    expect(api.callsTo('POST /groups')).toHaveLength(0);

    await user.type(screen.getByLabelText('Group name'), 'Al Asr Circle');
    await user.click(screen.getByRole('radio', { name: /Individual/ }));
    await user.click(screen.getByRole('radio', { name: /Forward/ }));
    await choose(user, document.body, 'Starting surah', /الملك/);
    await choose(user, document.body, 'Teacher', /Mona Adel Fathy/);
    await user.click(screen.getByRole('button', { name: 'Create group' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/school/groups/group-9'));
    expect(api.callsTo('POST /groups')[0]?.body).toEqual({
      schoolId: 'school-1',
      name: 'Al Asr Circle',
      learningMode: 'INDIVIDUAL',
      progression: 'FORWARD',
      startingSurah: 67,
      teacherId: 'teacher-2',
    });
  });

  it('shows a taken name on the name field', async () => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...BASE,
      'GET /teachers/schools/school-1': page([KHALED]),
      'POST /groups': apiError(409, 'GROUP_NAME_CONFLICT'),
    });
    renderApp('/school/groups/new');

    await user.type(await screen.findByLabelText('Group name'), 'Al Fajr Circle');
    await user.click(screen.getByRole('radio', { name: /Whole group/ }));
    await user.click(screen.getByRole('radio', { name: /Backward/ }));
    await choose(user, document.body, 'Starting surah', /الفاتحة/);
    await user.click(screen.getByRole('button', { name: 'Create group' }));

    expect(
      await screen.findByText('An active group of your school already has this name.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Group name')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('group details', () => {
  it('shows the group, its teacher, Quran settings and students, with the actions of an ACTIVE group', async () => {
    storeSession();
    const api = mockApi(groupPage());
    renderApp('/school/groups/group-1');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Al Fajr Circle' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Khaled Ahmed Hassan')).toBeInTheDocument();
    expect(await screen.findByText(/النبأ/)).toBeInTheDocument();
    expect(screen.getByText('Whole group')).toBeInTheDocument();
    expect(screen.getByText('Forward')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();

    const table = await screen.findByRole('table', { name: 'Students of Al Fajr Circle' });
    expect(within(table).getByRole('link', { name: 'Omar Ahmed Mohamed' })).toHaveAttribute(
      'href',
      '/school/students/student-1',
    );
    expect(screen.getByText('2 students in this group')).toBeInTheDocument();
    expect(api.callsTo('GET /groups/group-1/students')[0]?.params).toMatchObject({
      page: '1',
      sort: 'assignedAt',
    });
    // Only the four sections of the group: no attendance, memorization or evaluation.
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Students',
      'Weekly schedule',
      'Sessions',
      'History',
    ]);
  });

  it('is read-only once ARCHIVED', async () => {
    storeSession();
    mockApi(groupPage(group({ status: 'ARCHIVED', studentsCount: 0, teacher: null })));
    renderApp('/school/groups/group-1');

    expect(await screen.findByText(/This group is archived/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign a teacher' })).not.toBeInTheDocument();
    expect(await screen.findByText('No students')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a student' })).not.toBeInTheDocument();
  });

  it.each([
    ['a group of another school', ok(group({ schoolId: 'school-2' }))],
    ['403 ACCESS_DENIED', apiError(403, 'ACCESS_DENIED')],
    ['404 GROUP_NOT_FOUND', apiError(404, 'GROUP_NOT_FOUND')],
  ])('shows nothing of %s', async (_case, answer) => {
    storeSession();
    const api = mockApi({
      ...BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /groups/group-1': answer,
    });
    renderApp('/school/groups/group-1');

    expect(
      await screen.findByRole('heading', { name: 'This group is not available' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Al Fajr Circle')).not.toBeInTheDocument();
    expect(api.callsTo('GET /groups/group-1/students')).toHaveLength(0);
  });

  it('edits only what changed', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'PATCH /groups/group-1': ok(group({ name: 'Al Fajr Circle A' })),
      'GET /groups/group-1': [ok(FAJR), ok(group({ name: 'Al Fajr Circle A' }))],
    });
    renderApp('/school/groups/group-1');

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Al Fajr Circle' });
    await user.type(within(dialog).getByLabelText('Group name'), ' A');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.callsTo('PATCH /groups/group-1')).toHaveLength(1));
    expect(api.callsTo('PATCH /groups/group-1')[0]?.body).toEqual({ name: 'Al Fajr Circle A' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Al Fajr Circle A' }),
    ).toBeInTheDocument();
  });

  it('archives only after saying what it does; an empty reason is sent as none', async () => {
    const user = userEvent.setup();
    storeSession();
    const archived = group({ status: 'ARCHIVED', studentsCount: 0 });
    const api = mockApi({
      ...groupPage(),
      'POST /groups/group-1/archive': ok(archived),
      'GET /groups/group-1': [ok(FAJR), ok(archived)],
    });
    renderApp('/school/groups/group-1');

    await user.click(await screen.findByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Al Fajr Circle?' });
    expect(within(dialog).getByText(/2 students leave the group/)).toBeInTheDocument();
    expect(within(dialog).getByText(/weekly schedule is retired/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Archive group' }));

    await waitFor(() =>
      expect(api.callsTo('POST /groups/group-1/archive')[0]?.body).toEqual({ reason: null }),
    );
    expect(await screen.findByText(/This group is archived/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });
});

describe('the teacher of a group', () => {
  it('changes the teacher, showing a schedule conflict, and offers only other teachers of the school', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'GET /teachers/schools/school-1': page([KHALED, MONA]),
      'PUT /groups/group-1/teacher': [
        apiError(409, 'TEACHER_SCHEDULE_CONFLICT'),
        ok(group({ teacher: { id: 'teacher-2', name: 'Mona Adel Fathy' } })),
      ],
      'GET /groups/group-1': [
        ok(FAJR),
        ok(group({ teacher: { id: 'teacher-2', name: 'Mona Adel Fathy' } })),
      ],
    });
    renderApp('/school/groups/group-1');

    await user.click(await screen.findByRole('button', { name: 'Change teacher' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Change the teacher of Al Fajr Circle',
    });
    await user.click(within(dialog).getByLabelText('Teacher'));
    expect(await screen.findAllByRole('option')).toHaveLength(1);
    await user.click(screen.getByRole('option', { name: /Mona Adel Fathy/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Change teacher' }));

    expect(
      await within(dialog).findByText(
        "This overlaps the teacher's slots in another of their groups.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Change teacher' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.callsTo('PUT /groups/group-1/teacher').at(-1)?.body).toEqual({
      teacherId: 'teacher-2',
    });
    expect(await screen.findByText('Mona Adel Fathy')).toBeInTheDocument();
  });

  it('removes the teacher after confirmation', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'DELETE /groups/group-1/teacher': ok(group({ teacher: null })),
      'GET /groups/group-1': [ok(FAJR), ok(group({ teacher: null }))],
    });
    renderApp('/school/groups/group-1');

    await user.click(await screen.findByRole('button', { name: 'Remove teacher' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Remove Khaled Ahmed Hassan from this group?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Remove teacher' }));

    await waitFor(() => expect(api.callsTo('DELETE /groups/group-1/teacher')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: 'Assign a teacher' })).toBeInTheDocument();
  });
});

describe('students of a group', () => {
  it('adds an active student of the school who is in no group; one in another group cannot be chosen', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'GET /students/schools/school-1': page([
        student(),
        student({ id: 'student-3', fullName: 'Hoda Samia Hassan', nationalId: '30303030123456' }),
        student({
          id: 'student-4',
          fullName: 'Yassin Samia Hassan',
          nationalId: '30404040123456',
          groupId: 'group-2',
          groupName: 'Al Noor Circle',
        }),
      ]),
      'POST /groups/group-1/students': created(
        member({ studentId: 'student-3', fullName: 'Hoda Samia Hassan' }),
      ),
    });
    renderApp('/school/groups/group-1');

    await user.click(await screen.findByRole('button', { name: 'Add a student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a student to Al Fajr Circle' });
    await user.click(within(dialog).getByLabelText('Student'));
    // Omar is already in this group; Yassin is in another one (moved from there).
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    expect(screen.getByRole('option', { name: /Yassin Samia Hassan/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('option', { name: /Yassin Samia Hassan/ })).toHaveTextContent(
      'Already in Al Noor Circle',
    );
    expect(screen.getByRole('option', { name: /Hoda Samia Hassan/ })).toHaveTextContent('No group');
    expect(api.callsTo('GET /students/schools/school-1')[0]?.params).toMatchObject({
      'filter[status]': 'ACTIVE',
    });
    await user.click(screen.getByRole('option', { name: /Hoda Samia Hassan/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add a student' }));

    await waitFor(() =>
      expect(api.callsTo('POST /groups/group-1/students')[0]?.body).toEqual({
        studentId: 'student-3',
      }),
    );
    await waitFor(() =>
      expect(api.callsTo('GET /groups/group-1/students').length).toBeGreaterThan(1),
    );
  });

  it('points to the student when they are already in another group', async () => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...groupPage(),
      'GET /students/schools/school-1': page([
        student({ id: 'student-3', fullName: 'Hoda Samia Hassan' }),
      ]),
      'POST /groups/group-1/students': apiError(409, 'GROUP_STUDENT_ALREADY_ASSIGNED'),
    });
    renderApp('/school/groups/group-1');

    await user.click(await screen.findByRole('button', { name: 'Add a student' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a student to Al Fajr Circle' });
    await user.click(within(dialog).getByLabelText('Student'));
    await user.click(await screen.findByRole('option', { name: /Hoda Samia Hassan/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add a student' }));

    expect(await within(dialog).findByText(/already in a group/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open the student' })).toHaveAttribute(
      'href',
      '/school/students/student-3',
    );
  });

  it('moves a student to another active group only with a reason', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'GET /groups/schools/school-1': page([FAJR, NOOR], 2, 1, 100),
      'POST /groups/group-1/students/student-1/move': ok(
        member({ assignedAt: '2026-12-01T08:00:00.000Z' }),
      ),
    });
    renderApp('/school/groups/group-1');

    await rowAction(user, 'Omar Ahmed Mohamed', 'Move to another group');
    const dialog = await screen.findByRole('dialog', { name: 'Move Omar Ahmed Mohamed' });
    await user.click(within(dialog).getByLabelText('Move to'));
    // The current group is not offered.
    expect(await screen.findAllByRole('option')).toHaveLength(1);
    await user.click(screen.getByRole('option', { name: /Al Noor Circle/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Move to another group' }));
    expect(await within(dialog).findByText('Enter the reason.')).toBeInTheDocument();
    expect(api.callsTo('POST /groups/group-1/students/student-1/move')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/Reason/), 'Closer to his level');
    await user.click(within(dialog).getByRole('button', { name: 'Move to another group' }));

    await waitFor(() =>
      expect(api.callsTo('POST /groups/group-1/students/student-1/move')[0]?.body).toEqual({
        targetGroupId: 'group-2',
        reason: 'Closer to his level',
      }),
    );
  });

  it('takes a student out after confirmation, and shows their group periods', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'DELETE /groups/group-1/students/student-2': noContent(),
      'GET /groups/students/student-1/assignments': ok([
        {
          id: 'a-1',
          groupId: 'group-2',
          groupName: 'Al Noor Circle',
          assignedAt: '2026-09-01T08:00:00.000Z',
          assignedBy: 'user-1',
          unassignedAt: '2026-09-12T08:00:00.000Z',
          unassignedBy: 'user-1',
          endReason: 'MOVED',
        },
        {
          id: 'a-2',
          groupId: 'group-1',
          groupName: 'Al Fajr Circle',
          assignedAt: '2026-09-12T08:00:00.000Z',
          assignedBy: 'user-1',
          unassignedAt: null,
          unassignedBy: null,
          endReason: null,
        },
      ]),
    });
    renderApp('/school/groups/group-1');

    await rowAction(user, 'Laila Ahmed Mohamed', 'Take out of the group');
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Take Laila Ahmed Mohamed out of this group?',
    });
    await user.click(within(confirm).getByRole('button', { name: 'Take out of the group' }));
    await waitFor(() =>
      expect(api.callsTo('DELETE /groups/group-1/students/student-2')).toHaveLength(1),
    );

    await rowAction(user, 'Omar Ahmed Mohamed', 'Group history');
    const periods = await screen.findByRole('dialog', { name: 'Groups of Omar Ahmed Mohamed' });
    expect(await within(periods).findByText('Current')).toBeInTheDocument();
    expect(within(periods).getByText('Moved')).toBeInTheDocument();
    expect(within(periods).getByRole('link', { name: 'Al Noor Circle' })).toHaveAttribute(
      'href',
      '/school/groups/group-2',
    );
  });
});

describe('weekly schedule of a group', () => {
  const MONDAY = slot();

  function schedulePage() {
    return {
      ...groupPage(),
      'GET /group-schedules/group-1/slots': ok([MONDAY]),
      'GET /group-schedules/group-1/slots/history': ok([
        slot({
          id: 'slot-0',
          dayOfWeek: 'SUNDAY',
          status: 'RETIRED',
          retireReason: 'REMOVED',
          retiredAt: '2026-09-11T08:00:00.000Z',
        }),
      ]),
    };
  }

  it('shows the week and adds a slot on a free day, refusing a day that already has one', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...schedulePage(),
      'POST /group-schedules/group-1/slots': [
        apiError(409, 'TEACHER_SCHEDULE_CONFLICT'),
        created(
          slot({ id: 'slot-2', dayOfWeek: 'WEDNESDAY', startTime: '16:30', endTime: '17:30' }),
        ),
      ],
    });
    renderApp('/school/groups/group-1?tab=schedule');

    const week = await screen.findByRole('list', { name: 'Weekly schedule' });
    expect(await within(week).findByText(/6:00.PM – 7:00.PM/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add a slot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a weekly slot' });
    await user.click(within(dialog).getByLabelText('Day'));
    expect(await screen.findByRole('option', { name: /Monday/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(screen.getByRole('option', { name: 'Wednesday' }));
    await user.type(within(dialog).getByLabelText('Starts at'), '16:30');
    await user.type(within(dialog).getByLabelText('Ends at'), '17:30');
    await user.click(within(dialog).getByRole('button', { name: 'Add a slot' }));

    expect(await within(dialog).findByText(/overlaps the teacher's slots/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Add a slot' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.callsTo('POST /group-schedules/group-1/slots').at(-1)?.body).toEqual({
      dayOfWeek: 'WEDNESDAY',
      startTime: '16:30',
      endTime: '17:30',
    });
  });

  it('checks the times before calling the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi(schedulePage());
    renderApp('/school/groups/group-1?tab=schedule');

    await user.click(await screen.findByRole('button', { name: 'Add a slot on Tuesday' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a weekly slot' });
    await user.type(within(dialog).getByLabelText('Starts at'), '18:00');
    await user.type(within(dialog).getByLabelText('Ends at'), '17:00');
    await user.click(within(dialog).getByRole('button', { name: 'Add a slot' }));

    expect(
      await within(dialog).findByText('The end must be after the start, on the same day.'),
    ).toBeInTheDocument();
    expect(api.callsTo('POST /group-schedules/group-1/slots')).toHaveLength(0);
  });

  it('changes a slot sending only what changed, removes one, and lists earlier slots', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...schedulePage(),
      'PATCH /group-schedules/group-1/slots/slot-1': ok(slot({ id: 'slot-3', endTime: '19:30' })),
      'DELETE /group-schedules/group-1/slots/slot-1': noContent(),
    });
    renderApp('/school/groups/group-1?tab=schedule');

    await user.click(await screen.findByRole('button', { name: 'Change the Monday slot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the Monday slot' });
    const end = within(dialog).getByLabelText('Ends at');
    await user.clear(end);
    await user.type(end, '19:30');
    await user.click(within(dialog).getByRole('button', { name: 'Save change' }));
    await waitFor(() =>
      expect(api.callsTo('PATCH /group-schedules/group-1/slots/slot-1')[0]?.body).toEqual({
        endTime: '19:30',
      }),
    );

    await user.click(await screen.findByRole('button', { name: 'Remove the Monday slot' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove the Monday slot?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove slot' }));
    await waitFor(() =>
      expect(api.callsTo('DELETE /group-schedules/group-1/slots/slot-1')).toHaveLength(1),
    );

    await user.click(screen.getByRole('button', { name: /Earlier slots/ }));
    expect(await screen.findByText('Removed')).toBeInTheDocument();
  });
});

describe('sessions of a group', () => {
  it('lists the sessions read-only, in Cairo time, filtered and sorted by the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...groupPage(),
      'GET /teachers/schools/school-1': page([KHALED]),
      'GET /sessions/groups/group-1': page([
        classSession(),
        classSession({
          id: 'session-2',
          occurrenceDate: '2026-11-23',
          scheduledStart: '2026-11-23T16:00:00.000Z',
          scheduledEnd: '2026-11-23T17:00:00.000Z',
          status: 'CANCELLED',
          cancelSource: 'TEACHER',
          cancelReason: 'Teacher was ill',
          teacherId: 'teacher-9',
        }),
      ]),
    });
    renderApp('/school/groups/group-1');

    await openTab(user, 'Sessions');
    const table = await screen.findByRole('table', { name: 'Sessions of Al Fajr Circle' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent(/6:00.PM – 7:00.PM/);
    expect(rows[0]).toHaveTextContent('Completed');
    expect(
      await within(rows[0] as HTMLElement).findByText('Khaled Ahmed Hassan'),
    ).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Cancelled by the teacher: Teacher was ill');
    expect(rows[1]).toHaveTextContent('A teacher no longer at this school');
    expect(api.callsTo('GET /sessions/groups/group-1')[0]?.params).toMatchObject({
      sort: '-scheduledStart',
    });
    // Sessions are created and moved by the system; only the Teacher may cancel one.
    expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create|start/i })).not.toBeInTheDocument();

    await choose(user, document.body, 'Status', 'Cancelled');
    await waitFor(() =>
      expect(api.callsTo('GET /sessions/groups/group-1').at(-1)?.params).toMatchObject({
        'filter[status]': 'CANCELLED',
      }),
    );
  });
});

describe('history of a group', () => {
  it('shows what changed, with teacher names', async () => {
    storeSession();
    mockApi({
      ...groupPage(),
      'GET /teachers/schools/school-1': page([KHALED, MONA]),
      'GET /groups/group-1/history': ok([
        groupHistory(),
        groupHistory({
          id: 'gh-2',
          action: 'TEACHER_CHANGED',
          occurredAt: '2026-10-01T08:00:00.000Z',
          newName: null,
          previousTeacherId: 'teacher-2',
          newTeacherId: 'teacher-1',
        }),
      ]),
    });
    renderApp('/school/groups/group-1?tab=history');

    expect(await screen.findByText('Teacher changed')).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(await screen.findByText(/Mona Adel Fathy/)).toBeInTheDocument();
  });
});

describe('groups: access, isolation, language and theme', () => {
  it.each(['/school/groups', '/school/groups/new', '/school/groups/group-1'])(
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
      expect(api.calls.some((call) => /^\/(groups|group-schedules|sessions)/.test(call.path))).toBe(
        false,
      );
    },
  );

  it('switching school reloads the groups for the new school and never shows the previous ones', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /groups/schools/school-1': page([FAJR]),
      'GET /groups/schools/school-2': page([
        group({ id: 'group-7', schoolId: 'school-2', name: 'Al Huda Circle' }),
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
    const router = renderApp('/school/groups');
    expect(await screen.findByRole('link', { name: 'Al Fajr Circle' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Change role or workspace/ }));
    const switcher = await screen.findByRole('dialog', { name: 'Role and workspace' });
    await user.click(within(switcher).getByRole('button', { name: /Al Huda School/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/school'));

    await router.navigate('/school/groups');
    expect(await screen.findByRole('link', { name: 'Al Huda Circle' })).toBeInTheDocument();
    expect(screen.queryByText('Al Fajr Circle')).not.toBeInTheDocument();
    expect(api.callsTo('GET /groups/schools/school-2').length).toBeGreaterThan(0);
  });

  it('reads in Arabic, right to left, in the dark theme', async () => {
    await changeLanguage('ar');
    useThemeStore.getState().setPreference('dark');
    try {
      storeSession();
      mockApi({
        ...groupPage(),
        'GET /group-schedules/group-1/slots': ok([slot()]),
      });
      renderApp('/school/groups/group-1?tab=schedule');

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Al Fajr Circle' }),
      ).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute('dir', 'rtl');
      expect(document.documentElement).toHaveClass('dark');
      expect(screen.getByRole('tab', { name: 'الجدول الأسبوعي' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(screen.getByText('جماعي')).toBeInTheDocument();
      expect(await screen.findByText('الاثنين')).toBeInTheDocument();
      expect(
        screen
          .getAllByRole('link', { name: 'المجموعات' })
          .some((link) => link.getAttribute('aria-current') === 'page'),
      ).toBe(true);
    } finally {
      useThemeStore.getState().setPreference('system');
    }
  });
});
