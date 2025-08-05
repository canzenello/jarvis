def process_employees(employee_data):
    """
    Process employee data, calculate salaries, and display results.
    Handle potential errors gracefully.
    """
    # Corrected dictionary syntax
    employees = {
        "Alice": {"salary": 50000, "department": "Sales"},
        "Bob": {"salary": 60000, "department": "Marketing"},
        "Charlie": {"salary": 70000, "department": "Engineering"}
    }
    
    # Calculate total salary
    total_salary = sum(emp["salary"] for emp in employees.values())
    print(f"Total salary expenditure: ${total_salary:.2f}")
    
    # Display employee details with proper formatting
    print("\nEmployee Details:")
    for name, details in employees.items():
        print(f"- {name}: Salary = ${details['salary']:.2f}, Department = {details['department']}")
    
    # Demonstrate variable scope - using a local variable
    employee_count = len(employees)
    print(f"\nNumber of employees: {employee_count}")
    
    # Example of exception handling with specific error types
    try:
        # Attempt to convert salary to integer (for demonstration purposes)
        salary_int = int(50000.50)  # This will cause a ValueError
        print(f"Salary as integer: {salary_int}")
    except ValueError as e:
        print(f"Error converting salary to integer: {e}")
    except Exception as e:
        print(f"An unexpected error occurred: {e}")
    else:
        # This block executes if no exceptions occur
        print("Salary conversion successful!")
    finally:
        # This block always executes, regardless of exceptions
        print("Processing complete.")

# Example usage with sample data
sample_data = [
    {"name": "Alice", "salary": 50000, "department": "Sales"},
    {"name": "Bob", "salary": 60000, "department": "Marketing"},
    {"name": "Charlie", "salary": 70000, "department": "Engineering"}
]

process_employees(sample_data)