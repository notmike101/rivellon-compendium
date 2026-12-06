export default {
    test: {
        projects: [
            {
                test: {
                    name: 'unit',
                    environment: 'node',
                    include: ['tests/unit/**/*.test.js'],
                },
            },
        ],
    },
};
