# Dictionary with employee names and ages
employees = {"pam": 30, "jim": 28}

# Loop through the dictionary and print each employee's information
for name, age in employees.items():
    print(f"{name.capitalize()} is {age} years old.")

# Example of incorrect indentation - this will cause an error
# if True:
#     print("Incorrectly indented")

# Define a variable before using it
name = "Alice"
print(name)

# Function to convert user input to integer with error handling
def convert_to_integer(user_input):
    try:
        number = int(user_input)
        print(f'Result of function: {number}')
    except ValueError:
        # Handle non-integer input
        print("Error: Invalid input! Please enter a valid integer.")

# Example usage
convert_to_integer(50.22)
convert_to_integer("abc")

# Exception handling example
try:
    # Code that might raise an exception
    x = 1 / 0  # This will cause a ZeroDivisionError
    print(x)
except ZeroDivisionError:
    print("Cannot divide by zero!")
except Exception as e:
    print(f"An unexpected error occurred: {e}")