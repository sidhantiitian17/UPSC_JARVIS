# The app's syllabus against UPSC's own, line by line

Checked on 2026-12-26 against Section III of UPSC's Civil Services Examination 2026 notice, No. 05/2026-CSE of 4 February 2026
(<https://www.upsc.gov.in/uploads/2026/05/Civil-Services-Preliminary-Examination-2026-Notice-E.pdf>). Before = `43f17fb`.

In the tables, before and after count the microthemes under a line, not the line itself.

The microthemes are the assistant's drafts, not UPSC's words. Only the owner marks them reviewed, in the app.

## Counts

| Paper | Official lines | Microthemes before | Microthemes after | Items to study before | Items to study after |
|---|---:|---:|---:|---:|---:|
| Prelims GS Paper I | 7 | 40 | 178 | 40 | 138 |
| Prelims Paper II (CSAT) | 7 | 17 | 61 | 17 | 45 |
| Essay | 1 | 7 | 30 | 7 | 23 |
| GS Paper I | 12 | 71 | 319 | 71 | 250 |
| GS Paper II | 20 | 79 | 286 | 79 | 211 |
| GS Paper III | 20 | 70 | 248 | 70 | 181 |
| GS Paper IV | 9 | 32 | 98 | 33 | 71 |
| Sociology Paper I | 41 | 56 | 148 | 129 | 164 |
| Sociology Paper II | 57 | 57 | 183 | 73 | 146 |
| All | 174 | 429 | 1551 | 519 | 1229 |

An item to study is the smallest entry under a line: a microtheme with nothing below it, or a concept or thinker that
has no microtheme of its own. The coverage panel counts these.

## What was found

- **Wording:** GS I to IV and Sociology matched the notice word for word. 8 headings in Prelims, CSAT and Essay were
  reworded; they now carry UPSC's words.
- **Missing:** 14 lines had no microtheme: one in GS IV and 13 in Sociology I. The Sociology ones had concepts or
  thinkers only.
- **Not divided:** in Sociology II all 57 lines were a microtheme each, the whole UPSC line at once, with nothing smaller
  under them except some concepts and thinkers.
- **Too broad:** 100 lines had microthemes that held several subjects each. They are kept as headings, with smaller ones under them.
- **Good:** 3 lines needed no change.
- **Duplicated:** none before. Two names now stand in two papers on purpose, because both papers ask for them: soils and
  vegetation (Prelims, GS I) and objectivity (GS IV, Sociology I).
- **Not in the app:** the qualifying papers in English and the Indian languages, and optional subjects other than Sociology.

Whether a microtheme is small enough, or put in the right place, is a judgement. A machine cannot test it; the owner's review does.

Regenerate the check with `uv run python -m jarvis.syllabus.official ../../config/syllabus` from `apps/sidecar`.

## Prelims GS Paper I

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `pre.current` | Current events of national and international importance. | 4 | 16 | Too broad |
| `pre.history` | History of India and Indian National Movement. | 6 | 41 | Too broad, heading reworded |
| `pre.geography` | Indian and World Geography-Physical, Social, Economic Geography of India and the World. | 5 | 24 | Too broad, heading reworded |
| `pre.polity` | Indian Polity and Governance-Constitution, Political System, Panchayati Raj, Public Policy, Rights Issues, etc. | 7 | 29 | Too broad, heading reworded |
| `pre.economy` | Economic and Social Development-Sustainable Development, Poverty, Inclusion, Demographics, Social Sector Initiatives, etc. | 7 | 28 | Too broad, heading reworded |
| `pre.environment` | General issues on Environmental ecology, Bio-diversity and Climate Change - that do not require subject specialization. | 5 | 19 | Too broad, heading reworded |
| `pre.science` | General Science. | 6 | 21 | Too broad |

## Prelims Paper II (CSAT)

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `csat.comprehension` | Comprehension | 2 | 7 | Too broad |
| `csat.communication` | Interpersonal skills including communication skills | 1 | 4 | Too broad |
| `csat.reasoning` | Logical reasoning and analytical ability | 4 | 15 | Too broad |
| `csat.decision` | Decision making and problem solving | 1 | 4 | Too broad |
| `csat.mental` | General mental ability | 2 | 6 | Too broad |
| `csat.numeracy` | Basic numeracy (numbers and their relations, orders of magnitude, etc.) (Class X level) | 5 | 20 | Too broad, heading reworded |
| `csat.data` | Data interpretation (charts, graphs, tables, data sufficiency etc. — Class X level) | 2 | 5 | Too broad, heading reworded |

## Essay

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `essay.essay` | Candidates may be required to write essays on multiple topics. They will be expected to keep closely to the subject of the essay to arrange their ideas in orderly fashion, and to write concisely. Credit will be given for effective and exact expression. | 7 | 30 | Too broad, heading reworded |

## GS Paper I

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `gs1.culture.p1` | Indian culture will cover the salient aspects of Art Forms, literature and Architecture from ancient to modern times. | 11 | 61 | Too broad |
| `gs1.history.p1` | Modern Indian history from about the middle of the eighteenth century until the present- significant events, personalities, issues. | 6 | 42 | Too broad |
| `gs1.history.p2` | The Freedom Struggle — its various stages and important contributors/contributions from different parts of the country. | 8 | 39 | Too broad |
| `gs1.history.p3` | Post-independence consolidation and reorganization within the country. | 4 | 15 | Too broad |
| `gs1.history.p4` | History of the world will include events from 18th century such as industrial revolution, world wars, redrawal of national boundaries, colonization, decolonization, political philosophies like communism, capitalism, socialism etc.— their forms and effect on the society. | 8 | 35 | Too broad |
| `gs1.society.p1` | Salient features of Indian Society, Diversity of India. | 5 | 16 | Too broad |
| `gs1.society.p2` | Role of women and women’s organization, population and associated issues, poverty and developmental issues, urbanization, their problems and their remedies. | 6 | 25 | Too broad |
| `gs1.society.p3` | Effects of globalization on Indian society. | 3 | 7 | Too broad |
| `gs1.society.p4` | Social empowerment, communalism, regionalism & secularism. | 4 | 14 | Too broad |
| `gs1.geography.p1` | Salient features of world’s physical geography. | 5 | 27 | Too broad |
| `gs1.geography.p2` | Distribution of key natural resources across the world (including South Asia and the Indian sub-continent); factors responsible for the location of primary, secondary, and tertiary sector industries in various parts of the world (including India). | 6 | 22 | Too broad |
| `gs1.geography.p3` | Important Geophysical phenomena such as earthquakes, Tsunami, Volcanic activity, cyclone etc., geographical features and their location-changes in critical geographical features (including water-bodies and ice-caps) and in flora and fauna and the effects of such changes. | 5 | 16 | Too broad |

## GS Paper II

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `gs2.polity.p1` | Indian Constitution—historical underpinnings, evolution, features, amendments, significant provisions and basic structure. | 6 | 25 | Too broad |
| `gs2.polity.p2` | Functions and responsibilities of the Union and the States, issues and challenges pertaining to the federal structure, devolution of powers and finances up to local levels and challenges therein. | 6 | 26 | Too broad |
| `gs2.polity.p3` | Separation of powers between various organs dispute redressal mechanisms and institutions. | 4 | 12 | Too broad |
| `gs2.polity.p4` | Comparison of the Indian constitutional scheme with that of other countries. | 2 | 7 | Too broad |
| `gs2.polity.p5` | Parliament and State legislatures—structure, functioning, conduct of business, powers & privileges and issues arising out of these. | 5 | 20 | Too broad |
| `gs2.polity.p6` | Structure, organization and functioning of the Executive and the Judiciary—Ministries and Departments of the Government; pressure groups and formal/informal associations and their role in the Polity. | 5 | 18 | Too broad |
| `gs2.polity.p7` | Salient features of the Representation of People’s Act. | 3 | 11 | Too broad |
| `gs2.polity.p8` | Appointment to various Constitutional posts, powers, functions and responsibilities of various Constitutional Bodies. | 5 | 13 | Too broad |
| `gs2.polity.p9` | Statutory, regulatory and various quasi-judicial bodies. | 3 | 11 | Too broad |
| `gs2.governance.p1` | Government policies and interventions for development in various sectors and issues arising out of their design and implementation. | 3 | 11 | Too broad |
| `gs2.governance.p2` | Development processes and the development industry —the role of NGOs, SHGs, various groups and associations, donors, charities, institutional and other stakeholders. | 4 | 11 | Too broad |
| `gs2.governance.p3` | Important aspects of governance, transparency and accountability, e-governance- applications, models, successes, limitations, and potential; citizens charters, transparency & accountability and institutional and other measures. | 4 | 15 | Too broad |
| `gs2.governance.p4` | Role of civil services in a democracy. | 2 | 7 | Too broad |
| `gs2.socialjustice.p1` | Welfare schemes for vulnerable sections of the population by the Centre and States and the performance of these schemes; mechanisms, laws, institutions and Bodies constituted for the protection and betterment of these vulnerable sections. | 5 | 19 | Too broad |
| `gs2.socialjustice.p2` | Issues relating to development and management of Social Sector/Services relating to Health, Education, Human Resources. | 3 | 12 | Too broad |
| `gs2.socialjustice.p3` | Issues relating to poverty and hunger. | 2 | 7 | Too broad |
| `gs2.ir.p1` | India and its neighborhood- relations. | 6 | 19 | Too broad |
| `gs2.ir.p2` | Bilateral, regional and global groupings and agreements involving India and/or affecting India’s interests. | 4 | 18 | Too broad |
| `gs2.ir.p3` | Effect of policies and politics of developed and developing countries on India’s interests, Indian diaspora. | 3 | 10 | Too broad |
| `gs2.ir.p4` | Important International institutions, agencies and fora- their structure, mandate. | 4 | 14 | Too broad |

## GS Paper III

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `gs3.economy.p1` | Indian Economy and issues relating to planning, mobilization, of resources, growth, development and employment. | 6 | 22 | Too broad |
| `gs3.economy.p2` | Inclusive growth and issues arising from it. | 3 | 9 | Too broad |
| `gs3.economy.p3` | Government Budgeting. | 3 | 11 | Too broad |
| `gs3.economy.p4` | Effects of liberalization on the economy, changes in industrial policy and their effects on industrial growth. | 3 | 11 | Too broad |
| `gs3.economy.p5` | Infrastructure: Energy, Ports, Roads, Airports, Railways etc. | 4 | 17 | Too broad |
| `gs3.economy.p6` | Investment models. | 2 | 7 | Too broad |
| `gs3.agriculture.p1` | Major crops-cropping patterns in various parts of the country, - different types of irrigation and irrigation systems storage, transport and marketing of agricultural produce and issues and related constraints; e-technology in the aid of farmers. | 5 | 17 | Too broad |
| `gs3.agriculture.p2` | Issues related to direct and indirect farm subsidies and minimum support prices; Public Distribution System- objectives, functioning, limitations, revamping; issues of buffer stocks and food security; Technology missions; economics of animal-rearing. | 6 | 20 | Too broad |
| `gs3.agriculture.p3` | Food processing and related industries in India- scope’ and significance, location, upstream and downstream requirements, supply chain management. | 2 | 7 | Too broad |
| `gs3.agriculture.p4` | Land reforms in India. | 2 | 7 | Too broad |
| `gs3.scitech.p1` | Science and Technology- developments and their applications and effects in everyday life. | 3 | 11 | Too broad |
| `gs3.scitech.p2` | Achievements of Indians in science & technology; indigenization of technology and developing new technology. | 3 | 10 | Too broad |
| `gs3.scitech.p3` | Awareness in the fields of IT, Space, Computers, robotics, nano-technology, bio-technology and issues relating to intellectual property rights. | 5 | 20 | Too broad |
| `gs3.environment.p1` | Conservation, environmental pollution and degradation, environmental impact assessment. | 6 | 23 | Too broad |
| `gs3.disaster.p1` | Disaster and disaster management. | 3 | 13 | Too broad |
| `gs3.security.p1` | Linkages between development and spread of extremism. | 3 | 8 | Too broad |
| `gs3.security.p2` | Role of external state and non-state actors in creating challenges to internal security. | 2 | 6 | Too broad |
| `gs3.security.p3` | Challenges to internal security through communication networks, role of media and social networking sites in internal security challenges, basics of cyber security; money-laundering and its prevention. | 4 | 13 | Too broad |
| `gs3.security.p4` | Security challenges and their management in border areas - linkages of organized crime with terrorism. | 2 | 8 | Too broad |
| `gs3.security.p5` | Various Security forces and agencies and their mandate. | 3 | 8 | Too broad |

## GS Paper IV

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `gs4.ethics.intro` | This paper will include questions to test the candidates’ attitude and approach to issues relating to integrity, probity in public life and his problem solving approach to various issues and conflicts faced by him in dealing with society. Questions may utilise the case study approach to determine these aspects. The following broad areas will be covered: | 0 | 2 | Missing |
| `gs4.ethics.p2` | Ethics and Human Interface: Essence, determinants and consequences of Ethics in-human actions; dimensions of ethics; ethics - in private and public relationships. Human Values - lessons from the lives and teachings of great leaders, reformers and administrators; role of family society and educational institutions in inculcating values. | 5 | 17 | Too broad |
| `gs4.ethics.p3` | Attitude: content, structure, function; its influence and relation with thought and behaviour; moral and political attitudes; social influence and persuasion. | 4 | 12 | Too broad |
| `gs4.ethics.p4` | Aptitude and foundational values for Civil Service, integrity, impartiality and non-partisanship, objectivity, dedication to public service, empathy, tolerance and compassion towards the weaker-sections. | 3 | 11 | Too broad |
| `gs4.ethics.p5` | Emotional intelligence-concepts, and their utilities and application in administration and governance. | 2 | 6 | Too broad |
| `gs4.ethics.p6` | Contributions of moral thinkers and philosophers from India and world. | 3 | 8 | Too broad |
| `gs4.ethics.p7` | Public/Civil service values and Ethics in Public administration: Status and problems; ethical concerns and dilemmas in government and private institutions; laws, rules, regulations and conscience as sources of ethical guidance; accountability and ethical governance; strengthening of ethical and moral values in governance; ethical issues in international relations and funding; corporate governance. | 6 | 17 | Too broad |
| `gs4.ethics.p8` | Probity in Governance: Concept of public service; Philosophical basis of governance and probity; Information sharing and transparency in government, Right to Information, Codes of Ethics, Codes of Conduct, Citizen’s Charters, Work culture, Quality of service delivery, Utilization of public funds, challenges of corruption. | 6 | 17 | Too broad |
| `gs4.ethics.p9` | Case Studies on above issues. | 3 | 8 | Too broad |

## Sociology Paper I

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `soc1.s1.a` | Modernity and social changes in Europe and emergence of Sociology. | 2 | 3 | Too broad |
| `soc1.s1.b` | Scope of the subject and comparison with other social sciences. | 2 | 3 | Too broad |
| `soc1.s1.c` | Sociology and common sense. | 1 | 2 | Too broad |
| `soc1.s2.a` | Science, scientific method and critique. | 1 | 2 | Too broad |
| `soc1.s2.b` | Major theoretical strands of research methodology. | 3 | 4 | Too broad |
| `soc1.s2.c` | Positivism and its critique. | 2 | 3 | Too broad |
| `soc1.s2.d` | Fact value and objectivity. | 0 | 3 | Missing |
| `soc1.s2.e` | Non-positivist methodologies. | 2 | 2 | Good |
| `soc1.s3.a` | Qualitative and quantitative methods. | 3 | 3 | Good |
| `soc1.s3.b` | Techniques of data collection. | 3 | 4 | Too broad |
| `soc1.s3.c` | Variables, sampling, hypothesis, reliability and validity. | 0 | 6 | Missing |
| `soc1.s4.a` | Karl Marx - Historical materialism, mode of production, alienation, class struggle. | 0 | 6 | Missing |
| `soc1.s4.b` | Emile Durkhteim - Division of labour, social fact, suicide, religion and society. | 0 | 7 | Missing |
| `soc1.s4.c` | Max Weber - Social action, ideal types, authority, bureaucracy, protestant ethic and the spirit of capitalism. | 0 | 7 | Missing |
| `soc1.s4.d` | Talcolt Parsons - Social system, pattern variables. | 0 | 4 | Missing |
| `soc1.s4.e` | Robert K. Merton - Latent and manifest functions, conformity and deviance, reference groups. | 0 | 5 | Missing |
| `soc1.s4.f` | Mead - Self and identity. | 0 | 4 | Missing |
| `soc1.s5.a` | Concepts - equality, inequality, hierarchy, exclusion, poverty and deprivation. | 0 | 4 | Missing |
| `soc1.s5.b` | Theories of social stratification - Structural func tionalist theory, Marxist theory, Weberian theory. | 3 | 4 | Too broad |
| `soc1.s5.c` | Dimensions - Social stratification of class, status groups, gender, ethnicity and race. | 3 | 4 | Too broad |
| `soc1.s5.d` | Social mobility - open and closed systems, types of mobility, sources and causes of mobility. | 3 | 4 | Too broad |
| `soc1.s6.a` | Social organization of work in different types of society - slave society, feudal society, industrial capitalist society. | 2 | 3 | Too broad |
| `soc1.s6.b` | Formal and informal organization of work. | 2 | 3 | Too broad |
| `soc1.s6.c` | Labour and society. | 2 | 3 | Too broad |
| `soc1.s7.a` | Sociological theories of power. | 1 | 1 | Good |
| `soc1.s7.b` | Power elite, bureaucracy, pressure groups and political parties. | 2 | 4 | Too broad |
| `soc1.s7.c` | Nation, state, citizenship, democracy, civil society, ideology. | 0 | 5 | Missing |
| `soc1.s7.d` | Protest, agitation, social movements, collective action, revolution. | 3 | 4 | Too broad |
| `soc1.s8.a` | Sociological theories of religion. | 3 | 4 | Too broad |
| `soc1.s8.b` | Types of religious practices: animism, monism, pluralism, sects, cults. | 0 | 4 | Missing |
| `soc1.s8.c` | Religion in modern society: religion and science, secularization, religious revivalism, fundamen talism. | 1 | 5 | Too broad |
| `soc1.s9.a` | Family, household, marriage. | 0 | 3 | Missing |
| `soc1.s9.b` | Types and forms of family. | 2 | 3 | Too broad |
| `soc1.s9.c` | Lineage and descent. | 0 | 3 | Missing |
| `soc1.s9.d` | Patriarchy and sexual division of labour. | 1 | 3 | Too broad |
| `soc1.s9.e` | Contem porary trends. | 2 | 3 | Too broad |
| `soc1.s10.a` | Sociological theories of social change. | 2 | 4 | Too broad |
| `soc1.s10.b` | Development and dependency. | 2 | 3 | Too broad |
| `soc1.s10.c` | Agents of social change. | 1 | 2 | Too broad |
| `soc1.s10.d` | Education and social change. | 1 | 2 | Too broad |
| `soc1.s10.e` | Science, technology and social change. | 1 | 2 | Too broad |

## Sociology Paper II

| Node | UPSC's line | Before | After | Finding |
|---|---|---:|---:|---|
| `soc2.a.i.a` | Indology (G.S. Ghure). | 0 | 3 | Not divided |
| `soc2.a.i.b` | Structural functionalism (M. N. Srinivas). | 0 | 2 | Not divided |
| `soc2.a.i.c` | Marxist sociology (A. R. Desai). | 0 | 2 | Not divided |
| `soc2.a.ii.a` | Social background of Indian nationalism. | 0 | 2 | Not divided |
| `soc2.a.ii.b` | Modernization of Indian tradition. | 0 | 2 | Not divided |
| `soc2.a.ii.c` | Protests and movements during the colonial period. | 0 | 2 | Not divided |
| `soc2.a.ii.d` | Social reforms. | 0 | 3 | Not divided |
| `soc2.b.i.a` | The idea of Indian village and village studies. | 0 | 2 | Not divided |
| `soc2.b.i.b` | Agrarian social structure— evolution of land tenure system, land reforms. | 0 | 2 | Not divided |
| `soc2.b.ii.a` | Perspectives on the study of caste systems: G. S. Ghurye, M. N. Srinivas, Louis Dumont, Andre Beteille. | 0 | 5 | Not divided |
| `soc2.b.ii.b` | Features of caste system. | 0 | 2 | Not divided |
| `soc2.b.ii.c` | Untouchability-forms and perspectives | 0 | 3 | Not divided |
| `soc2.b.iii.a` | Definitional problems. | 0 | 2 | Not divided |
| `soc2.b.iii.b` | Geographical spread. | 0 | 2 | Not divided |
| `soc2.b.iii.c` | Colonial policies and tribes. | 0 | 2 | Not divided |
| `soc2.b.iii.d` | Issues of integration and autonomy. | 0 | 2 | Not divided |
| `soc2.b.iv.a` | Agrarian class structure. | 0 | 2 | Not divided |
| `soc2.b.iv.b` | Industrial class structure. | 0 | 2 | Not divided |
| `soc2.b.iv.c` | Middle classes in India. | 0 | 2 | Not divided |
| `soc2.b.v.a` | Lineage and descent in India. | 0 | 2 | Not divided |
| `soc2.b.v.b` | Types of kinship systems. | 0 | 2 | Not divided |
| `soc2.b.v.c` | Family and marriage in India. | 0 | 2 | Not divided |
| `soc2.b.v.d` | Household dimensions of the family. | 0 | 2 | Not divided |
| `soc2.b.v.e` | Patriarchy, entitlements and sexual division oflabour. | 0 | 3 | Not divided |
| `soc2.b.vi.a` | Religious communities in India. | 0 | 2 | Not divided |
| `soc2.b.vi.b` | Problems of religious minorities. | 0 | 2 | Not divided |
| `soc2.c.i.a` | Idea of development planning and mixed economy. | 0 | 2 | Not divided |
| `soc2.c.i.b` | Constitution, law and social change. | 0 | 2 | Not divided |
| `soc2.c.i.c` | Education and social change. | 0 | 2 | Not divided |
| `soc2.c.ii.a` | Programmes of rural development, Community Development Programme, cooperatives, poverty alleviation schemes. | 0 | 3 | Not divided |
| `soc2.c.ii.b` | Green revolution and social change. | 0 | 2 | Not divided |
| `soc2.c.ii.c` | Changing modes of production in Indian agriculture. | 0 | 1 | Not divided |
| `soc2.c.ii.d` | Problems of rural labour, bondage, migration. | 0 | 3 | Not divided |
| `soc2.c.iii.a` | Evolution of modern industry in India. | 0 | 2 | Not divided |
| `soc2.c.iii.b` | Growth of urban settlements in India. | 0 | 2 | Not divided |
| `soc2.c.iii.c` | Working class: structure, growth, class mobilization. | 0 | 2 | Not divided |
| `soc2.c.iii.d` | Informal sector, child labour. | 0 | 2 | Not divided |
| `soc2.c.iii.e` | Slums and deprivation in urban areas. | 0 | 2 | Not divided |
| `soc2.c.iv.a` | Nation, democracy and citizenship. | 0 | 3 | Not divided |
| `soc2.c.iv.b` | Political parties, pressure groups, social and political elite. | 0 | 3 | Not divided |
| `soc2.c.iv.c` | Regionalism and decentralization of power. | 0 | 2 | Not divided |
| `soc2.c.iv.d` | Secularization. | 0 | 1 | Not divided |
| `soc2.c.v.a` | Peasants and farmers movements. | 0 | 2 | Not divided |
| `soc2.c.v.b` | Women’s movement. | 0 | 2 | Not divided |
| `soc2.c.v.c` | Backward classes & Dalit movements. | 0 | 2 | Not divided |
| `soc2.c.v.d` | Environmental movements. | 0 | 2 | Not divided |
| `soc2.c.v.e` | Ethnicity and Identity movements. | 0 | 2 | Not divided |
| `soc2.c.vi.a` | Population size, growth, composition and distribution. | 0 | 2 | Not divided |
| `soc2.c.vi.b` | Components of population growth: birth, death, migration. | 0 | 2 | Not divided |
| `soc2.c.vi.c` | Population Policy and family planning. | 0 | 2 | Not divided |
| `soc2.c.vi.d` | Emerging issues: ageing, sex ratios, child and infant mortality, reproductive health. | 0 | 4 | Not divided |
| `soc2.c.vii.a` | Crisis of development : displacement, environmental problems and sustainability. | 0 | 2 | Not divided |
| `soc2.c.vii.b` | Poverty, deprivation and inequalities. | 0 | 2 | Not divided |
| `soc2.c.vii.c` | Violence against women. | 0 | 2 | Not divided |
| `soc2.c.vii.d` | Caste conflicts. | 0 | 2 | Not divided |
| `soc2.c.vii.e` | Ethnic conflicts, communalism, religious revivalism. | 0 | 3 | Not divided |
| `soc2.c.vii.f` | Illiteracy and disparities in education. | 0 | 2 | Not divided |
