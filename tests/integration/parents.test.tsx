import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';

import { routeConfig } from '@/app/router/route-config';
import { initAuth } from '@/features/auth';
import { changeLanguage } from '@/lib/i18n';

import { storeSession } from '../setup/auth-fixtures';
import { apiError, created, mockApi, ok, type FakeRequest } from '../setup/fake-api';
import {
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
 * School Manager, phase 2: Parents of the ACTIVE school (Swagger tag "Parents").
 */

type User = ReturnType<typeof userEvent.setup>;

const AHMED = parent();
const SAMIA = parent({
  id: 'parent-2',
  userId: 'user-12',
  name: 'Samia Hassan Omar',
  phone: '+201009876543',
  address: { administrativeUnitId: 'unit-7', villageName: null, since: '2026-09-03T08:00:00.000Z' },
  schoolIds: ['school-1', 'school-2'],
  createdAt: '2026-09-03T08:00:00.000Z',
});

/** The session's school (`GET /schools/{id}`, SCHOOL_MANAGER may read their own). */
const OWN_SCHOOL = ok({
  id: 'school-1',
  code: 'SC-000001',
  name: 'Al Noor Quran School',
  status: 'ACTIVE',
  organizationId: 'org-1',
  countryId: 'eg',
  villageName: null,
  gps: { latitude: 30.1, longitude: 31.2, accuracyMeters: 8 },
  administrativeUnitId: 'unit-7',
  administrativeUnit: {
    id: 'unit-7',
    name: 'Qalyub',
    divisionType: { id: 'dt-2', code: 'MARKAZ', name: 'Markaz', pluralName: null },
    country: { id: 'eg', iso2: 'EG', name: 'Egypt' },
    path: [
      {
        id: 'unit-1',
        name: 'Qalyubia',
        divisionType: { id: 'dt-1', code: 'GOV', name: 'Governorate', pluralName: null },
      },
    ],
  },
  createdBy: 'user-1',
  applicantUserId: null,
  applicantName: null,
  decidedBy: null,
  decidedAt: null,
  rejectionReason: null,
  createdAt: '2026-01-01T08:00:00.000Z',
  updatedAt: '2026-01-01T08:00:00.000Z',
});

function renderApp(path: string) {
  initAuth();
  const router = createMemoryRouter(routeConfig, { initialEntries: [path] });
  renderWithProviders(<RouterProvider router={router} />);
  return router;
}

const listCalls = (calls: FakeRequest[]) =>
  calls.filter((call) => call.path === '/parents/schools/school-1');

/** Text of each row of the parents table. */
async function rows() {
  const table = await screen.findByRole('table', { name: 'Parents of the school' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);
}

async function fillRegistration(
  user: User,
  values: { name?: string; phone?: string; locality?: string },
) {
  if (values.name !== undefined)
    await user.type(await screen.findByLabelText('Full name'), values.name);
  if (values.phone !== undefined)
    await user.type(screen.getByLabelText('Phone number'), values.phone);
  if (values.locality !== undefined)
    await user.type(screen.getByLabelText(/Village or locality/), values.locality);
}

describe('parents list', () => {
  it('lists the parents of the active school, a page at a time, sorted by the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': (request) => {
        const query = request.params as Record<string, string>;
        if (query.page === '2') return page([SAMIA], 21, 2);
        return page([AHMED], 21, 1);
      },
    });
    const router = renderApp('/school/parents');

    expect(await screen.findByRole('heading', { level: 1, name: 'Parents' })).toBeInTheDocument();
    expect(await rows()).toEqual(['Ahmed Mohamed Ali+201001234567NoneBarmashaSep 1, 2026']);
    expect(screen.getByText('21 parents')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ahmed Mohamed Ali' })).toHaveAttribute(
      'href',
      '/school/parents/parent-1',
    );
    expect(listCalls(api.calls)[0]?.params).toEqual({
      page: '1',
      pageSize: '20',
      sort: '-createdAt',
    });

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(async () =>
      expect(await rows()).toEqual(['Samia Hassan Omar+201009876543NoneNot enteredSep 3, 2026']),
    );
    expect(router.state.location.search).toBe('?page=2');

    // The only sort the API allows on this list: registration date.
    await user.click(screen.getByLabelText('Sort by'));
    await user.click(await screen.findByRole('option', { name: 'Oldest first' }));
    await waitFor(() =>
      expect(listCalls(api.calls).at(-1)?.params).toEqual({
        page: '1',
        pageSize: '20',
        sort: 'createdAt',
      }),
    );
    // No search or filter exists in the contract, so none is offered.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.path.includes('school-2'))).toBe(false);
  });

  it('says when the school has no parents, and shows a failure with a retry', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': [apiError(500, 'INTERNAL_ERROR'), page([])],
    });
    renderApp('/school/parents');

    expect(await screen.findByText('The parents could not be loaded.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No parents yet')).toBeInTheDocument();
    expect(listCalls(api.calls)).toHaveLength(2);
  });
});

describe('parent registration', () => {
  it('registers a parent for the active school with a new account, and says how they sign in', async () => {
    const user = userEvent.setup();
    storeSession();
    const registered = parent({
      id: 'parent-9',
      address: { ...AHMED.address, villageName: 'Kafr Hamza' },
    });
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /schools/school-1': OWN_SCHOOL,
      'POST /parents': created({
        parent: registered,
        link: {
          id: 'link-1',
          parentId: 'parent-9',
          schoolId: 'school-1',
          linkedAt: '2026-12-01T08:00:00.000Z',
          linkedBy: 'user-1',
          unlinkedAt: null,
          unlinkedBy: null,
          isActive: true,
        },
        accountCreated: true,
      }),
      'GET /students/parents/parent-9': page([]),
    });
    const router = renderApp('/school/parents/new');

    // The area is the school's own; only the locality is typed.
    expect(await screen.findByText('Qalyubia › Qalyub')).toBeInTheDocument();
    await fillRegistration(user, {
      name: '  Ahmed   Mohamed Ali ',
      phone: '01001234567',
      locality: 'Kafr Hamza',
    });
    await user.click(screen.getByRole('button', { name: 'Register parent' }));

    expect(await screen.findByText('A new account was created')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/school/parents/parent-9');
    expect(api.callsTo('POST /parents')).toHaveLength(1);
    expect(api.callsTo('POST /parents')[0]?.body).toEqual({
      schoolId: 'school-1',
      name: 'Ahmed Mohamed Ali',
      phone: '01001234567',
      villageName: 'Kafr Hamza',
    });
    // The answer of the registration is shown; it is not fetched again.
    expect(api.callsTo('GET /parents/parent-9')).toHaveLength(0);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Ahmed Mohamed Ali' }),
    ).toBeInTheDocument();
  });

  it('reuses an existing account by its name and says nothing of it was changed', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /schools/school-1': OWN_SCHOOL,
      'POST /parents': created({ parent: AHMED, link: {}, accountCreated: false }),
      'GET /students/parents/parent-1': page([]),
    });
    renderApp('/school/parents/new');

    await fillRegistration(user, { name: 'Ahmed Mohamed Ali', phone: '01001234567' });
    await user.click(screen.getByRole('button', { name: 'Register parent' }));

    expect(await screen.findByText('An existing account was linked')).toBeInTheDocument();
    expect(screen.getByText(/its name, password and address were not changed/)).toBeInTheDocument();
    expect(api.callsTo('POST /parents')[0]?.body).toMatchObject({ villageName: null });
  });

  it('checks the three-part name and the phone before calling the API', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /schools/school-1': OWN_SCHOOL,
    });
    renderApp('/school/parents/new');

    await user.click(await screen.findByRole('button', { name: 'Register parent' }));
    expect(await screen.findAllByText('This field is required.')).toHaveLength(2);

    await fillRegistration(user, { name: 'Ahmed Mohamed', phone: 'abc' });
    await user.click(screen.getByRole('button', { name: 'Register parent' }));
    expect(
      await screen.findByText(
        "Enter exactly three names: first name, father's name and grandfather's name.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Enter a valid phone number.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), 'Ahmed Mohamed Ali Hassan');
    await user.click(screen.getByRole('button', { name: 'Register parent' }));
    expect(
      await screen.findByText(
        "Enter exactly three names: first name, father's name and grandfather's name.",
      ),
    ).toBeInTheDocument();
    expect(api.callsTo('POST /parents')).toHaveLength(0);
  });

  it.each([
    [
      409,
      'PARENT_IDENTITY_CONFLICT',
      'This phone number belongs to an account with a different name. Check the name and the number.',
    ],
    [
      409,
      'PARENT_ORGANIZATION_CONFLICT',
      'This phone number belongs to a parent of another organization.',
    ],
    [409, 'PARENT_ALREADY_LINKED_TO_SCHOOL', 'This parent is already linked to your school.'],
    [422, 'PARENT_ACCOUNT_INACTIVE', 'The account of this phone number is deactivated.'],
  ])('puts %s %s on the phone field', async (status, code, message) => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /schools/school-1': OWN_SCHOOL,
      'POST /parents': apiError(status, code),
    });
    renderApp('/school/parents/new');

    await fillRegistration(user, { name: 'Ahmed Mohamed Ali', phone: '01001234567' });
    await user.click(screen.getByRole('button', { name: 'Register parent' }));

    const phone = screen.getByLabelText('Phone number');
    await waitFor(() =>
      expect(phone).toHaveAccessibleDescription(expect.stringContaining(message)),
    );
    expect(phone).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains a school without an area, before and after trying', async () => {
    const user = userEvent.setup();
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /schools/school-1': ok({
        ...(OWN_SCHOOL.body as { data: object }).data,
        administrativeUnitId: null,
        administrativeUnit: null,
      }),
      'POST /parents': apiError(409, 'PARENT_SCHOOL_ADDRESS_MISSING'),
    });
    renderApp('/school/parents/new');

    expect(
      await screen.findByText(/Your school has no area recorded, so parents cannot be registered/),
    ).toBeInTheDocument();
    await fillRegistration(user, { name: 'Ahmed Mohamed Ali', phone: '01001234567' });
    await user.click(screen.getByRole('button', { name: 'Register parent' }));
    expect(
      await screen.findByText(
        'Your school has no area recorded, so parents cannot be registered through it yet.',
      ),
    ).toBeInTheDocument();
  });
});

describe('parent details', () => {
  it('shows a parent of the active school, their address and their children in THIS school only', async () => {
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /parents/parent-2': ok(SAMIA),
      'GET /students/parents/parent-2': page([
        student({ id: 'student-1', parentId: 'parent-2', fullName: 'Omar Samia Hassan' }),
        student({
          id: 'student-9',
          parentId: 'parent-2',
          schoolId: 'school-2',
          fullName: 'Laila Samia Hassan',
        }),
      ]),
    });
    renderApp('/school/parents/parent-2');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Samia Hassan Omar' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Also linked to 1 other school')).toBeInTheDocument();
    expect(await screen.findByText('Qalyubia › Qalyub')).toBeInTheDocument();
    expect(screen.getAllByText('Not entered').length).toBeGreaterThan(0);

    const children = screen.getByRole('region', { name: 'Children in this school' });
    expect(
      await within(children).findByRole('link', { name: 'Omar Samia Hassan' }),
    ).toHaveAttribute('href', '/school/students/student-1');
    expect(within(children).queryByText('Laila Samia Hassan')).not.toBeInTheDocument();
    expect(within(children).getByText('1 student in this school')).toBeInTheDocument();
    expect(within(children).getByRole('link', { name: 'Register a child' })).toHaveAttribute(
      'href',
      '/school/students/new?parent=parent-2',
    );
    expect(api.callsTo('GET /students/parents/parent-2')[0]?.params).toMatchObject({
      pageSize: '100',
    });
  });

  it('edits the locality only, and clears it when emptied', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/parent-1': ok(AHMED),
      'GET /students/parents/parent-1': page([]),
      'PATCH /parents/parent-1': (request) => {
        const { villageName } = request.body as { villageName: string | null };
        return ok({ ...AHMED, address: { ...AHMED.address, villageName } });
      },
    });
    renderApp('/school/parents/parent-1');
    await screen.findByRole('heading', { level: 1, name: 'Ahmed Mohamed Ali' });

    await user.click(screen.getByRole('button', { name: 'Edit locality' }));
    const dialog = await screen.findByRole('dialog', {
      name: /Village or locality of Ahmed Mohamed Ali/,
    });
    const input = within(dialog).getByLabelText(/Village or locality/);
    expect(input).toHaveValue('Barmasha');
    await user.clear(input);
    await user.type(input, 'Kafr Hamza');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Kafr Hamza')).toBeInTheDocument();
    expect(api.callsTo('PATCH /parents/parent-1')[0]?.body).toEqual({ villageName: 'Kafr Hamza' });

    await user.click(screen.getByRole('button', { name: 'Edit locality' }));
    const again = await screen.findByRole('dialog');
    await user.clear(within(again).getByLabelText(/Village or locality/));
    await user.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.callsTo('PATCH /parents/parent-1')).toHaveLength(2));
    expect(api.callsTo('PATCH /parents/parent-1')[1]?.body).toEqual({ villageName: null });
  });

  it('removes the parent from this school after confirmation, and explains the refusal while they have students', async () => {
    const user = userEvent.setup();
    storeSession();
    const api = mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/parent-1': ok(AHMED),
      'GET /students/parents/parent-1': page([]),
      'DELETE /parents/parent-1/schools/school-1': [
        apiError(422, 'PARENT_HAS_STUDENTS_IN_SCHOOL'),
        ok({ id: 'link-1', parentId: 'parent-1', schoolId: 'school-1', isActive: false }),
      ],
      'GET /parents/schools/school-1': page([]),
    });
    const router = renderApp('/school/parents/parent-1');
    await screen.findByRole('heading', { level: 1, name: 'Ahmed Mohamed Ali' });

    await user.click(screen.getByRole('button', { name: 'Remove from school' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Remove Ahmed Mohamed Ali from this school?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Remove from school' }));
    expect(
      await within(dialog).findByText(
        'This parent still has students in this school, so they cannot be removed from it.',
      ),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Remove from school' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/school/parents'));
    expect(api.callsTo('DELETE /parents/parent-1/schools/school-1')).toHaveLength(2);
  });

  it.each([
    ['a parent linked only to another school', ok(parent({ schoolIds: ['school-2'] }))],
    ['403 ACCESS_DENIED', apiError(403, 'ACCESS_DENIED')],
    ['404 PARENT_NOT_FOUND', apiError(404, 'PARENT_NOT_FOUND')],
  ])('shows nothing of %s', async (_case, answer) => {
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens([SCHOOL_1, SCHOOL_2])),
      'GET /parents/parent-1': answer,
      'GET /students/parents/parent-1': page([]),
    });
    renderApp('/school/parents/parent-1');

    expect(
      await screen.findByRole('heading', { name: 'This parent is not available' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Ahmed Mohamed Ali')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to parents' })).toHaveAttribute(
      'href',
      '/school/parents',
    );
  });

  it('reads in Arabic, right to left', async () => {
    await changeLanguage('ar');
    storeSession();
    mockApi({
      ...PEOPLE_BASE,
      'POST /auth/refresh': ok(schoolManagerTokens()),
      'GET /parents/schools/school-1': page([AHMED]),
    });
    renderApp('/school/parents');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'أولياء الأمور' }),
    ).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(await screen.findByRole('link', { name: 'Ahmed Mohamed Ali' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'أولياء الأمور' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
